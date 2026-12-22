'use client'
import { useState } from 'react'
import type { SideTotals } from '@kastrel/market'
import { num, pct, signedUsdCompact, usdCompact, when } from '../lib/format.ts'
import { BIG_ACCOUNTS, longShare, type Positioning } from '../lib/positioning.ts'
import type { Polled } from '../lib/use-poll.ts'
import { SplitBar } from './SplitBar.tsx'

const FIRST = 10

function SideLine({ name, s }: { name: 'Long' | 'Short'; s: SideTotals }) {
  return (
    <div>
      <dt><i className={`key ${name.toLowerCase()}`} />{name}</dt>
      <dd>{usdCompact(s.size)}</dd>
      <dd className="mute">{s.accounts} accounts, {num(s.leverage, 1)}x on average, open PnL <span className={s.pnl >= 0 ? 'up' : 'down'}>{signedUsdCompact(s.pnl)}</span></dd>
    </div>
  )
}

/** Which side the big accounts are on, overall and per coin. */
export function CrowdCard({ p }: { p: Polled<Positioning> & { retry(): void } }) {
  const [all, setAll] = useState(false)
  if (!p.data) {
    return (
      <section className="card lit crowd">
        <h2>Long or short</h2>
        {p.failed
          ? <div className="empty-card"><p>The positions of the big accounts did not load from Hyperliquid.</p><button className="btn" onClick={p.retry}>Try again</button></div>
          : <p className="loader">Reading the positions of the {BIG_ACCOUNTS} largest accounts</p>}
      </section>
    )
  }
  const { crowd: c, asked, read, minAccountValue, asOf } = p.data
  const rows = all ? c.coins : c.coins.slice(0, FIRST)
  return (
    <section className="card lit crowd">
      <div className="crowd-head">
        <h2>Long or short</h2>
        <span className="mute">Read {when(asOf)} UTC, every 5 minutes</span>
      </div>
      <p className="soft">The {asked} largest accounts that traded on Hyperliquid in the last 30 days, each worth {usdCompact(minAccountValue)} or more. {c.holders} of them hold a position right now.</p>
      {read < asked && <p className="warn">Read {read} of {asked} accounts this time. The split covers those {read}.</p>}
      {p.failed && <p className="warn">The last refresh failed. This is the read from {when(asOf)} UTC.</p>}
      <SplitBar long={c.long.size} short={c.short.size} tall />
      <dl className="crowd-sides">
        <SideLine name="Long" s={c.long} />
        <SideLine name="Short" s={c.short} />
      </dl>
      <div className="scroll-x">
        <table className="data">
          <thead><tr><th>Market</th><th>Split</th><th>Long</th><th>Short</th><th>Accounts, long and short</th><th>Open PnL, long</th><th>Open PnL, short</th></tr></thead>
          <tbody>{rows.map(x => {
            const s = longShare(x.long.size, x.short.size)
            return (
              <tr key={x.coin}>
                <td><b>{x.coin}</b></td>
                <td className="split-cell"><SplitBar long={x.long.size} short={x.short.size} /><span>{s === null ? '' : `${pct(s, 0)} long`}</span></td>
                <td>{usdCompact(x.long.size)}</td>
                <td>{usdCompact(x.short.size)}</td>
                <td>{x.long.accounts} and {x.short.accounts}</td>
                <td className={x.long.pnl >= 0 ? 'up' : 'down'}>{x.long.accounts ? signedUsdCompact(x.long.pnl) : <span className="mute">None open</span>}</td>
                <td className={x.short.pnl >= 0 ? 'up' : 'down'}>{x.short.accounts ? signedUsdCompact(x.short.pnl) : <span className="mute">None open</span>}</td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      {c.coins.length > FIRST && <button className="btn more" onClick={() => setAll(!all)}>{all ? `Top ${FIRST} only` : `All ${c.coins.length} markets they hold`}</button>}
      <p className="fine wide">Every long on an exchange has a short on the other side, so the market as a whole is always half long and half short. What this shows is which side the big accounts chose. Some of them hedge coins they hold elsewhere, so a short is not always a bet on a fall. Hyperliquid&apos;s own vault is left out, because its job is to take the other side of trades.</p>
    </section>
  )
}
