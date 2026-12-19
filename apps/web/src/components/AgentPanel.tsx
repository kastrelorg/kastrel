'use client'
import { useEffect, useRef } from 'react'
import type { Level } from '@kestrel/agent/tools'
import { answerApproval, approval, ask, busy, limits, log, QUESTIONS, readNow, setLimits, stopRun } from '../lib/agent.ts'
import { price, usd } from '../lib/format.ts'
import { openNote } from '../lib/marks.ts'
import { useSignal } from '../lib/signal.ts'
import { ChartTree } from './ChartTree.tsx'
import { Icon, Logo } from './icons.tsx'

const LEVELS: { name: string; does: string }[] = [
  { name: 'Talk', does: 'Only talks. Nothing on your chart, nothing in your ticket.' },
  { name: 'Draw', does: 'Draws and leaves notes on the chart.' },
  { name: 'Ask', does: 'Also builds orders, and waits for your tap on every one.' },
  { name: 'Act', does: 'May place orders alone inside its limits, at 70% confidence or more. This rule-based read has never been that sure, so it still asks.' },
]

export function AgentPanel() {
  const l = useSignal(limits)
  const rows = useSignal(log)
  const working = useSignal(busy)
  const plan = useSignal(approval)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = list.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [rows, plan])

  return (
    <section className={`panel lit agent-panel ${l.killSwitch ? 'stopped' : ''}`} aria-label="Kestrel, the agent">
      <header>
        <Logo size={22} /><h2>Kestrel</h2><i className={`pulse ${working ? 'on' : ''}`} />
        <button className="kill" aria-pressed={l.killSwitch} title={l.killSwitch ? 'Turn Kestrel back on' : 'Stop Kestrel at once'} onClick={() => setLimits({ killSwitch: !l.killSwitch })}>{Icon.power}<span>{l.killSwitch ? 'Turn on' : 'Stop'}</span></button>
      </header>
      <div className="levels" role="radiogroup" aria-label="What Kestrel may do">
        {LEVELS.map((x, i) => <button key={x.name} role="radio" aria-checked={l.level === i} title={x.does} onClick={() => setLimits({ level: i as Level })}>{x.name}</button>)}
      </div>
      <p className="does">{l.killSwitch ? 'Stopped. Your open positions are untouched.' : LEVELS[l.level].does}</p>
      <ChartTree />

      <div className="log scroll" ref={list} aria-live="polite">
        {!rows.length && <p className="empty">Ask for a read. The notes land on the chart, each with the price that would prove it wrong.</p>}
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

      <div className="asks">
        {working
          ? <button className="btn" onClick={stopRun}>Stop this read</button>
          : <button className="btn primary" data-agent-target="chat.input" disabled={l.killSwitch} onClick={() => void readNow()}>Read this chart</button>}
        <div className="qs">{QUESTIONS.map(q => <button key={q.id} disabled={working} onClick={() => ask(q.id)}>{q.text}</button>)}</div>
        <p className="fine">Rule-based preview. Free chat with Claude is not connected yet.</p>
      </div>
    </section>
  )
}
