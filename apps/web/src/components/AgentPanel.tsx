'use client'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { answerApproval, approval, busy, doing, helpOpen, limits, log, readNow, setLimits, stopRun } from '../lib/agent.ts'
import { ask } from '../lib/ask.ts'
import { usd } from '../lib/format.ts'
import { MAX_QUESTION } from '../lib/chat-wire.ts'
import { addFiles, draft, openDraft } from '../lib/idea.ts'
import { openNote } from '../lib/marks.ts'
import { useSignal } from '../lib/signal.ts'
import { MAY } from '../lib/words.ts'
import { ChartTree } from './ChartTree.tsx'
import { Help } from './Help.tsx'
import { IdeaForm } from './IdeaForm.tsx'
import { Icon, Logo } from './icons.tsx'
import { OrderCard } from './OrderCard.tsx'
import { VerdictCard } from './VerdictCard.tsx'

const pictures = (d: DataTransfer | null) => [...(d?.files ?? [])].filter(f => f.type.startsWith('image/'))

export function AgentPanel() {
  const l = useSignal(limits)
  const working = useSignal(busy)
  const help = useSignal(helpOpen)
  const sharing = useSignal(draft) !== null
  const [over, setOver] = useState(false)
  useEffect(() => {
    // a picture pasted anywhere in the app can only be meant for Kastrel
    const onPaste = (e: ClipboardEvent) => {
      const list = pictures(e.clipboardData)
      if (!list.length) return
      e.preventDefault()
      void addFiles(list)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])
  const drag = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); void addFiles(pictures(e.dataTransfer)) },
  }
  return (
    <section className={`panel lit agent-panel ${l.killSwitch ? 'stopped' : ''} ${over ? 'over' : ''}`} aria-label="Kastrel, the agent" {...drag}>
      <header>
        <Logo size={22} /><h2>Kastrel</h2><i className={`pulse ${working ? 'on' : ''}`} />
        <button className="kill" aria-pressed={l.killSwitch} title={l.killSwitch ? 'Turn Kastrel back on' : 'Stop Kastrel at once'} onClick={() => setLimits({ killSwitch: !l.killSwitch })}>{Icon.power}<span>{l.killSwitch ? 'Turn on' : 'Stop'}</span></button>
        <button className="ask-help" aria-expanded={help} aria-controls="kastrel-help" title="How this works" onClick={() => helpOpen.set(!help)}>{Icon.help}<span>Help</span></button>
      </header>
      {help ? <Help /> : <><ChartTree /><Log /></>}
      <div className="asks">
        {working
          ? <button className="btn" onClick={stopRun}>Stop</button>
          : sharing ? <IdeaForm stopped={l.killSwitch} /> : (
            <>
              <button className="btn primary" disabled={l.killSwitch} onClick={() => { helpOpen.set(false); void readNow() }}>Read this chart</button>
              <button className="btn share-in" disabled={l.killSwitch} onClick={openDraft}>{Icon.picture}<span>Check a shared analysis<small>Picture, TradingView or X link</small></span></button>
            </>
          )}
        <Ask />
        <p className="may">{l.killSwitch ? 'Stopped. Your open positions are untouched.' : `${MAY[l.level].line}${l.level < 2 ? '' : ` Up to ${l.maxLeverage}x and ${usd(l.maxMarginPerTrade, 0)} a trade.`}`}{!help && !l.killSwitch && <button onClick={() => helpOpen.set(true)}>Change</button>}</p>
      </div>
    </section>
  )
}

function Ask() {
  const [text, setText] = useState('')
  return (
    <form className="chatbox" onSubmit={e => { e.preventDefault(); void ask(text); setText('') }}>
      <input data-agent-target="chat.input" value={text} maxLength={MAX_QUESTION} placeholder="Ask anything about the chart" aria-label="Ask Kastrel" autoComplete="off" enterKeyHint="send" onChange={e => setText(e.target.value)} />
      <button aria-label="Send" disabled={!text.trim()}>{Icon.send}</button>
    </form>
  )
}

function Log() {
  const rows = useSignal(log)
  const plan = useSignal(approval)
  const working = useSignal(busy)
  const now = useSignal(doing)
  const list = useRef<HTMLDivElement>(null)
  const count = useRef(0)
  const lastRated = rows.findLast(r => r.rated)?.id
  useEffect(() => {
    const el = list.current
    if (!el) return
    // a new line glides in; words added to the last one just keep it in view, unless the user scrolled up to read
    const grew = rows.length !== count.current
    count.current = rows.length
    if (grew || plan || el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTo({ top: el.scrollHeight, behavior: grew ? 'smooth' : 'auto' })
  }, [rows, plan, now])
  return (
    <div className="log scroll" ref={list} aria-live="polite">
      {!rows.length && <p className="empty">Ask me anything about this chart, or tap Read this chart. My notes land on it, each with the price that would prove it wrong.</p>}
      {rows.map(r => (r.noteId
        ? <button key={r.id} className="row note" onClick={() => openNote.set(r.noteId!)}>{Icon.note}<span>{r.text}</span></button>
        : r.rated ? <VerdictCard key={r.id} r={r.rated} last={!working && !plan && r.id === lastRated} />
        : r.pictures ? <figure key={r.id} className="row user given">{r.pictures.map((p, i) => <img key={i} src={p} alt="The chart you shared" />)}<figcaption>{r.text}<small>{r.label}</small></figcaption></figure>
        : <p key={r.id} className={`row ${r.kind}`}>{r.text}</p>))}
      {plan && (
        <div className="approve" role="group" aria-label="Waiting for you">
          {plan.order && plan.form ? <OrderCard plan={plan} order={plan.order} form={plan.form} /> : (
            <>
              <header><b>{plan.title}</b></header>
              {plan.facts && <dl>{plan.facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
              <p>{plan.text}</p>
              <small>{plan.reason}</small>
              <div className="two"><button className="btn" onClick={() => void answerApproval(false)}>Decline</button><button className="btn primary" onClick={() => void answerApproval(true)}>Approve</button></div>
            </>
          )}
        </div>
      )}
      {now && !plan && <p className="row doing">{now}</p>}
    </div>
  )
}
