'use client'
import { useMemo, useState } from 'react'
import { signedUsd, signedUsdCompact } from '../lib/format.ts'
import type { ClosedTrade } from '../lib/ledger.ts'
import { byDay, monthGrid } from '../lib/my-stats.ts'
import { Icon } from './icons.tsx'

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** months counted from year zero, so going back and forth is plain arithmetic */
const monthOf = (ms: number) => new Date(ms).getUTCFullYear() * 12 + new Date(ms).getUTCMonth()
const trades = (n: number) => `${n} ${n === 1 ? 'trade' : 'trades'}`

/** One square per day: what the trades that closed on it came to. */
export function DayCalendar({ history }: { history: ClosedTrade[] }) {
  const days = useMemo(() => byDay(history), [history])
  const first = useMemo(() => monthOf(Math.min(...history.map(t => t.closedAt))), [history])
  const last = monthOf(Date.now())
  const [at, setAt] = useState(last)
  const cells = monthGrid(Math.floor(at / 12), at % 12)
  const shown = cells.flatMap(k => (k && days.has(k) ? [days.get(k)!] : []))
  const net = shown.reduce((a, d) => a + d.net, 0)
  const most = Math.max(1, ...shown.map(d => Math.abs(d.net)))
  return (
    <section className="card">
      <div className="cal-head">
        <h2>Day by day</h2>
        {shown.length > 0 && <span className={net >= 0 ? 'up' : 'down'}>{signedUsd(net)}</span>}
        <div className="cal-nav">
          <button aria-label="Month before" disabled={at <= first} onClick={() => setAt(at - 1)}>{Icon.fold}</button>
          <b>{MONTH.format(Date.UTC(Math.floor(at / 12), at % 12, 1))}</b>
          <button aria-label="Month after" disabled={at >= last} onClick={() => setAt(at + 1)}>{Icon.fold}</button>
        </div>
      </div>
      <div className="cal">
        {DAYS.map(d => <span key={d} className="cal-day">{d}</span>)}
        {cells.map((k, i) => {
          const d = k ? days.get(k) : undefined
          return (
            <div key={k ?? `off${i}`} className={`cell${k ? '' : ' off'}${d ? (d.net >= 0 ? ' gain' : ' loss') : ''}`} title={d && `${k}: ${signedUsd(d.net)}, ${trades(d.trades)}`}
              style={d && ({ '--deep': `${Math.round(10 + 30 * Math.sqrt(Math.abs(d.net) / most))}%` } as React.CSSProperties)}>
              {k && <small>{+k.slice(8)}</small>}
              {d && <><b className={d.net >= 0 ? 'up' : 'down'}>{signedUsdCompact(d.net)}</b><span>{trades(d.trades)}</span></>}
            </div>
          )
        })}
      </div>
      <p className="fine">Days in UTC, by when a trade closed.</p>
    </section>
  )
}
