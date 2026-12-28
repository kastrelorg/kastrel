'use client'
import type { Level } from '@kastrel/agent/tools'
import { helpOpen, limits, setLimits } from '../lib/agent.ts'
import { ask } from '../lib/ask.ts'
import { useSignal } from '../lib/signal.ts'
import { EXAMPLES, MAY, WORDS } from '../lib/words.ts'
import { Icon } from './icons.tsx'
import { LimitFields } from './LimitFields.tsx'

/** Everything a newcomer may wonder about, behind one button, so the chat itself stays a chat. */
export function Help() {
  const l = useSignal(limits)
  return (
    <div className="help scroll" id="kastrel-help">
      <button className="back" onClick={() => helpOpen.set(false)}>{Icon.fold}Back to chat</button>

      <h3>How it works</h3>
      <ol>
        <li>Ask anything about the chart in your own words, in any language. Or tap <b>Read this chart</b> for a quick read with levels and notes.</li>
        <li>Saw an analysis somewhere? <b>Check a shared analysis</b> takes the picture, or a link to a TradingView idea or a post on X. Kastrel checks it against live prices and says whether it holds up.</li>
        <li>Tap a note to see what would prove it wrong.</li>
        <li>If it finds a setup, it fills in an order for you. Change the size, the leverage or the stop as you like. Nothing is placed until you approve.</li>
      </ol>

      <h3>Try asking</h3>
      <ul className="try">{EXAMPLES.map(x => <li key={x}><button onClick={() => void ask(x)}>{x}{Icon.send}</button></li>)}</ul>

      <h3>What Kastrel may do</h3>
      <div className="may-list" role="radiogroup" aria-label="What Kastrel may do">
        {MAY.map((x, i) => (
          <button key={x.name} role="radio" aria-checked={l.level === i} onClick={() => setLimits({ level: i as Level })}><i /><span><b>{x.name}</b>{x.does}</span></button>
        ))}
      </div>

      <h3>Its limits</h3>
      <LimitFields />

      <h3>Words on the chart</h3>
      <dl>{WORDS.map(w => <div key={w.name}><dt>{w.name}</dt><dd>{w.text}</dd></div>)}</dl>

      <a className="btn full-docs" href="/docs" target="_blank" rel="noopener">Read the full docs</a>
      <p className="fine">The chat runs on Claude by Anthropic. What you type or share goes there, together with what this chart and your practice account show.</p>
    </div>
  )
}
