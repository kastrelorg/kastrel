'use client'
import { ask } from '../lib/ask.ts'
import { canTrade, factsOf, passed, type Rated } from '../lib/verdict.ts'
import { VERDICT_NAME } from '../lib/words.ts'
import { Icon } from './icons.tsx'

const ANYWAY = 'Build an order from that idea anyway. I decide whether to take it.'

/** What Kastrel makes of somebody else's analysis. An order, when there is one, follows in a card of its own. */
export function VerdictCard({ r, last }: { r: Rated; last: boolean }) {
  const gone = passed(r)
  return (
    <section className={`verdict ${r.verdict}`} aria-label="Verdict on the shared analysis">
      <header><b>{r.market}{r.side === 'none' ? '' : `, ${r.side}`}{r.interval && <small> {r.interval}</small>}</b><span>{VERDICT_NAME[r.verdict]}</span></header>
      <p>{r.reason}</p>
      <ul>{r.points.map(p => <li key={p.text} className={p.supports ? 'pro' : 'con'}>{p.supports ? Icon.check : Icon.close}<span><i>{p.supports ? 'For it: ' : 'Against it: '}</i>{p.text}</span></li>)}</ul>
      <dl>{factsOf(r).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {gone && <p className="gone">Price is already past its {gone}.</p>}
      {last && !r.built && canTrade(r) && <button className="mini" onClick={() => void ask(ANYWAY)}>Build an order anyway</button>}
    </section>
  )
}
