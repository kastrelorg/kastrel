'use client'
import type { Level } from '@kestrel/agent/tools'
import { ask, helpOpen, limits, setLimits } from '../lib/agent.ts'
import { useSignal } from '../lib/signal.ts'
import { EXAMPLES, MAY, WORDS } from '../lib/words.ts'
import { Icon } from './icons.tsx'

/** Everything a newcomer may wonder about, behind one button, so the chat itself stays a chat. */
export function Help() {
  const l = useSignal(limits)
  return (
    <div className="help scroll" id="kestrel-help">
      <button className="back" onClick={() => helpOpen.set(false)}>{Icon.fold}Back to chat</button>

      <h3>How it works</h3>
      <ol>
        <li>Tap <b>Read this chart</b>. Kestrel marks the levels it sees and pins a few notes.</li>
        <li>Tap a note to see what would prove it wrong.</li>
        <li>If it finds a setup, it fills in an order for you. Nothing is placed until you approve.</li>
      </ol>

      <h3>Try asking</h3>
      <ul className="try">{EXAMPLES.map(x => <li key={x}><button onClick={() => ask(x)}>{x}{Icon.send}</button></li>)}</ul>

      <h3>What Kestrel may do</h3>
      <div className="may-list" role="radiogroup" aria-label="What Kestrel may do">
        {MAY.map((x, i) => (
          <button key={x.name} role="radio" aria-checked={l.level === i} onClick={() => setLimits({ level: i as Level })}><i /><span><b>{x.name}</b>{x.does}</span></button>
        ))}
      </div>

      <h3>Words on the chart</h3>
      <dl>{WORDS.map(w => <div key={w.name}><dt>{w.name}</dt><dd>{w.text}</dd></div>)}</dl>

      <a className="btn full-docs" href="/docs" target="_blank" rel="noopener">Read the full docs</a>
      <p className="fine">This preview follows fixed rules, so it only knows what is listed here. Free chat with Claude is not connected yet.</p>
    </div>
  )
}
