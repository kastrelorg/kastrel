'use client'
import { duration, num, price, signedPct, signedUsd, usd, when } from '../lib/format.ts'
import type { ClosedTrade } from '../lib/ledger.ts'
import { sharing } from '../lib/share-card.ts'
import { Icon } from './icons.tsx'

const HOW = { user: 'Closed by you', agent: 'Closed by Kastrel', take_profit: 'Target', stop_loss: 'Stop', liquidation: 'Liquidated' }

export function ClosedTable({ rows }: { rows: ClosedTrade[] }) {
  return (
    <table className="data">
      <thead><tr><th>Closed, UTC</th><th>Market</th><th>Size</th><th>Entry</th><th>Exit</th><th>Held</th><th>Fees, funding</th><th>How</th><th>Net</th><th /></tr></thead>
      <tbody>{rows.map(t => (
        <tr key={t.id}>
          <td>{when(t.closedAt)}</td>
          <td><b className={t.side === 'long' ? 'up' : 'down'}>{t.side === 'long' ? 'Long' : 'Short'}</b> {t.market} <span className="mute">{num(t.leverage, 0)}x{t.openedBy === 'agent' ? ', by Kastrel' : ''}</span></td>
          <td>{usd(t.qty * t.entry, 0)} <span className="mute">on {usd(t.margin)}</span></td>
          <td>{price(t.market, t.entry)}</td><td>{price(t.market, t.exit)}</td><td>{duration(t.closedAt - t.openedAt)}</td>
          <td>{usd(t.fees)}, {usd(t.funding)}</td>
          <td className={t.reason === 'liquidation' ? 'caution' : ''}>{HOW[t.reason]}{t.forfeited ? ', too quick to count' : ''}</td>
          <td className={t.net >= 0 ? 'up' : 'down'}><b>{signedUsd(t.net)}</b> {signedPct(t.roe)}</td>
          <td><button className="icon-btn" aria-label="Share this trade" title="Share this trade" onClick={() => sharing.set(t)}>{Icon.share}</button></td>
        </tr>
      ))}</tbody>
    </table>
  )
}
