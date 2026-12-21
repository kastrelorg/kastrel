'use client'
import { useEffect, useRef, useState } from 'react'
import { answerApproval, approval, ask, busy, helpOpen, limits, log, readNow, setLimits, stopRun } from '../lib/agent.ts'
import { price, usd } from '../lib/format.ts'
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
          ? <button className="btn" onClick={stopRun}>Stop this read</button>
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
    <form className="chatbox" onSubmit={e => { e.preventDefault(); ask(text); setText('') }}>
      <input data-agent-target="chat.input" value={text} maxLength={200} placeholder="Ask about this chart" aria-label="Ask Kastrel" autoComplete="off" enterKeyHint="send" onChange={e => setText(e.target.value)} />
      <button aria-label="Send" disabled={!text.trim()}>{Icon.send}</button>
    </form>
  )
}

function Log() {
  const rows = useSignal(log)
  const plan = useSignal(approval)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = list.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [rows, plan])
  return (
    <div className="log scroll" ref={list} aria-live="polite">
      {!rows.length && <p className="empty">Tap Read this chart. The notes land on it, each with the price that would prove it wrong.</p>}
      {rows.map(r => (r.noteId
        ? <button key={r.id} className="row note" onClick={() => openNote.set(r.noteId!)}>{Icon.note}<span>{r.text}</span></button>
        : <p key={r.id} className={`row ${r.kind}`}>{r.text}</p>))}
      {plan && (
        <div className="approve" role="group" aria-label="Order waiting for you">
          <header><b className={plan.input.side === 'long' ? 'up' : 'down'}>{plan.input.side === 'long' ? 'Long' : 'Short'} {plan.input.market}</b><span className="num">{usd(plan.input.margin, 0)} at {plan.input.leverage}x</span></header>
          <dl>
            <div><dt>Stop</dt><dd className="down">{price(plan.input.market, plan.input.stop_loss)}</dd></div>
            <div><dt>Target</dt><dd className="up">{price(plan.input.market, plan.input.take_profit)}</dd></div>
            <div><dt>Confidence</dt><dd>{Math.round(plan.input.confidence * 100)}%</dd></div>
          </dl>
          <p>{plan.input.thesis}</p>
          <small>{plan.reason}</small>
          <div className="two"><button className="btn" onClick={() => answerApproval(false)}>Decline</button><button className="btn primary" onClick={() => answerApproval(true)}>Approve</button></div>
        </div>
      )}
    </div>
  )
}
