'use client'
import { useState } from 'react'
import type { LiqBand, MarketRow } from '@kastrel/market'
import { anyPrice, pct, usdCompact } from '../lib/format.ts'
import type { Positioning } from '../lib/positioning.ts'

const COINS = 6
/** the distance the sentence on top talks about */
const NEAR = 0.1

function within(bands: LiqBand[], side: 'long' | 'short'): string {
  const sum = bands.reduce((a, b) => (b.to <= NEAR ? a + b[side] : a), 0)
  return sum ? usdCompact(sum) : 'none'
}

/** Where the big accounts get liquidated, as a ladder around the price: shorts above it, longs below. */
export function LiqCard({ data, rows }: { data: Positioning; rows: MarketRow[] }) {
  const coins = data.crowd.coins.filter(c => rows.some(r => r.coin === c.coin)).slice(0, COINS)
  const [picked, setPicked] = useState('BTC')
  const c = coins.find(x => x.coin === picked) ?? coins[0]
  if (!c) return null
  const mark = rows.find(r => r.coin === c.coin)!.mark
  const top = Math.max(...c.liquidations.flatMap(b => [b.long, b.short]), 1)
  // empty steps between two full ones stay, so distance reads true; empty ones at the far end go
  const reach = (side: 'long' | 'short') => c.liquidations.slice(0, c.liquidations.findLastIndex(b => b[side] > 0) + 1)
  const step = (b: LiqBand, side: 'long' | 'short') => {
    const dir = side === 'short' ? 1 : -1
    const [low, high] = [mark * (1 + dir * b.from), mark * (1 + dir * b.to)].sort((x, y) => x - y)
    return (
      <tr key={`${side}${b.from}`}>
        <th scope="row">{pct(b.from, 0).replace('%', '')} to {pct(b.to, 0)} {side === 'short' ? 'up' : 'down'}</th>
        <td className="mute">{anyPrice(low)} to {anyPrice(high)}</td>
        <td className="liq-bar"><i className={side} style={{ transform: `scaleX(${b[side] / top})` }} /></td>
        <td>{b[side] ? usdCompact(b[side]) : <span className="mute">None</span>}</td>
      </tr>
    )
  }
  const none = !c.liquidations.some(b => b.long || b.short)
  return (
    <section className="card crowd">
      <div className="crowd-head">
        <h2>Where big accounts get liquidated</h2>
        <div className="seg" role="group" aria-label="Coin">{coins.map(x => <button key={x.coin} aria-pressed={x === c} onClick={() => setPicked(x.coin)}>{x.coin}</button>)}</div>
      </div>
      {none ? <p className="empty">None of these accounts has a {c.coin} liquidation price within 50% of the market.</p> : (
        <>
          <p className="soft">A {pct(NEAR, 0)} fall in {c.coin} would liquidate {within(c.liquidations, 'long')} of their longs. A {pct(NEAR, 0)} rise would liquidate {within(c.liquidations, 'short')} of their shorts.</p>
          <div className="scroll-x">
            <table className="liq">
              <tbody>{reach('short').map(b => step(b, 'short')).reverse()}</tbody>
              <tbody className="liq-now"><tr><th scope="row">{c.coin} now</th><td colSpan={3}>{anyPrice(mark)}</td></tr></tbody>
              <tbody>{reach('long').map(b => step(b, 'long'))}</tbody>
            </table>
          </div>
        </>
      )}
      <p className="fine wide">Only the {data.read} largest accounts, so the real totals are higher. An account can add margin at any time, which moves its liquidation price away. Price is not pulled to these levels by itself, but a move that reaches one gets extra fuel from the forced orders.</p>
    </section>
  )
}
