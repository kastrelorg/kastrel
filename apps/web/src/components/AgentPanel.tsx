'use client'
import { useEffect, useRef, useState } from 'react'
import { answerApproval, approval, busy, doing, helpOpen, limits, log, readNow, setLimits, stopRun } from '../lib/agent.ts'
import { ask } from '../lib/ask.ts'
import { price, usd } from '../lib/format.ts'
import { MAX_QUESTION } from '../lib/chat-wire.ts'
import { openNote } from '../lib/marks.ts'
import { useSignal } from '../lib/signal.ts'
import { MAY } from '../lib/words.ts'
import { ChartTree } from './ChartTree.tsx'
import { Help } from './Help.tsx'
import { Icon, Logo } from './icons.tsx'

export function AgentPanel() {
  const l = useSignal(limits)
  const working = useSignal(busy)
  const help = useSignal(helpOpen)
  return (
    <section className={`panel lit agent-panel ${l.killSwitch ? 'stopped' : ''}`} aria-label="Kastrel, the agent">
      <header>
        <Logo size={22} /><h2>Kastrel</h2><i className={`pulse ${working ? 'on' : ''}`} />
        <button className="kill" aria-pressed={l.killSwitch} title={l.killSwitch ? 'Turn Kastrel back on' : 'Stop Kastrel at once'} onClick={() => setLimits({ killSwitch: !l.killSwitch })}>{Icon.power}<span>{l.killSwitch ? 'Turn on' : 'Stop'}</span></button>
        <button className="ask-help" aria-expanded={help} aria-controls="kastrel-help" title="How this works" onClick={() => helpOpen.set(!help)}>{Icon.help}<span>Help</span></button>
      </header>
      {help ? <Help /> : <><ChartTree /><Log /></>}
      <div className="asks">
        {working
          ? <button className="btn" onClick={stopRun}>Stop</button>
          : <button className="btn primary" disabled={l.killSwitch} onClick={() => { helpOpen.set(false); void readNow() }}>Read this chart</button>}
        <Ask />
        <p className="may">{l.killSwitch ? 'Stopped. Your open positions are untouched.' : MAY[l.level].line}{!help && !l.killSwitch && <button onClick={() => helpOpen.set(true)}>Change</button>}</p>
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
  const now = useSignal(doing)
  const list = useRef<HTMLDivElement>(null)
  const count = useRef(0)
  useEffect(() => {
    const el = list.current
    if (!el) return
    // a new line glides in; words added to the last one just keep it in view, unless the user scrolled up to read
    const grew = rows.length !== count.current
    count.current = rows.length
    if (grew || plan || el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTo({ top: el.scrollHeight, behavior: grew ? 'smooth' : 'auto' })
  }, [rows, plan, now])
  const o = plan?.order
  return (
    <div className="log scroll" ref={list} aria-live="polite">
      {!rows.length && <p className="empty">Ask me anything about this chart, or tap Read this chart. My notes land on it, each with the price that would prove it wrong.</p>}
      {rows.map(r => (r.noteId
        ? <button key={r.id} className="row note" onClick={() => openNote.set(r.noteId!)}>{Icon.note}<span>{r.text}</span></button>
        : <p key={r.id} className={`row ${r.kind}`}>{r.text}</p>))}
      {plan && (
        <div className="approve" role="group" aria-label="Waiting for you">
          {o ? (
            <>
              <header><b className={o.side === 'long' ? 'up' : 'down'}>{o.side === 'long' ? 'Long' : 'Short'} {o.market}</b><span className="num">{usd(o.margin, 0)} at {o.leverage}x</span></header>
              <dl>
                <div><dt>{o.type === 'market' ? 'Entry' : `${o.type === 'limit' ? 'Limit' : 'Stop'} order`}</dt><dd>{o.type === 'market' ? 'Now, at market' : `at ${price(o.market, o.price ?? 0)}`}</dd></div>
                <div><dt>Stop</dt><dd className="down">{price(o.market, o.stop_loss)}</dd></div>
                {o.take_profit !== undefined && <div><dt>Target</dt><dd className="up">{price(o.market, o.take_profit)}</dd></div>}
                <div><dt>Chance it gives itself</dt><dd>{Math.round(o.confidence * 100)}%</dd></div>
              </dl>
            </>
          ) : <><header><b>{plan.title}</b></header>{plan.facts && <dl>{plan.facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}</>}
          <p>{plan.text}</p>
          <small>{plan.reason}</small>
          <div className="two"><button className="btn" onClick={() => void answerApproval(false)}>Decline</button><button className="btn primary" onClick={() => void answerApproval(true)}>Approve</button></div>
        </div>
      )}
      {now && !plan && <p className="row doing">{now}</p>}
    </div>
  )
}
