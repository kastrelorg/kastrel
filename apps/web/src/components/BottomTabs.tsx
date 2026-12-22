'use client'
import Link from 'next/link'
import { memo, useState } from 'react'
import { equity as equityOf, liquidationPrice, MARKETS, type Position } from '@kastrel/paper-engine'
import { account, cancelOrder, closePosition, say, setStops, type Result } from '../lib/account.ts'
import { alerts, removeAlert } from '../lib/alerts.ts'
import { decimal } from '../lib/amount.ts'
import { coinOf, num, pct, price, reasonText, signedPct, signedUsd, usd, when } from '../lib/format.ts'
import { ctxs, type Coin } from '../lib/live.ts'
import { sharing } from '../lib/share-card.ts'
import { useSignal } from '../lib/signal.ts'
import { breakEven, netAt } from '../lib/sizing.ts'
import { bottomTab, view, type BottomTab } from '../lib/view.ts'
import { ClosedTable } from './ClosedTable.tsx'
import { Icon, Logo } from './icons.tsx'

const told = (r: Result, done?: string) => {
  if (!r.ok) say(reasonText(r.reason), 'bad')
  else if (done) say(done)
}

export function BottomTabs() {
  const s = useSignal(account)
  const rings = useSignal(alerts)
  const tab = useSignal(bottomTab)
  const [open, setOpen] = useState<string | null>(null)
  const tabs: [BottomTab, string, number][] = [
    ['positions', 'Positions', s.positions.length], ['orders', 'Orders', s.orders.length], ['alerts', 'Alerts', rings.filter(a => !a.firedAt).length],
    ['history', 'History', s.history.length], ['journal', 'Agent journal', s.journal.length],
  ]
  return (
    <section className="panel bottom" aria-label="Your account">
      <div className="tabs" role="tablist">
        {tabs.map(([id, name, n]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => bottomTab.set(id)}>{name}{n > 0 && <small>{n}</small>}</button>)}
        <Link className="more" href="/app/history">All history, yours and public</Link>
      </div>
      <div className="scroll" data-agent-target={tab}>
        {tab === 'positions' && (s.positions.length ? (
          <table className="data positions"><thead><tr><th>Market</th><th>Size</th><th>Entry</th><th>Mark</th><th>Liquidation</th><th>Target, stop</th><th>PnL</th><th /></tr></thead>
            <tbody>{s.positions.map(p => <PositionRow key={p.id} p={p} open={open === p.id} toggle={() => setOpen(open === p.id ? null : p.id)} />)}</tbody></table>
        ) : <p className="empty">No open positions.</p>)}
        {tab === 'orders' && (s.orders.length ? (
          <table className="data"><thead><tr><th>Market</th><th>Type</th><th>Price</th><th>Margin</th><th>Target, stop</th><th>Placed</th><th /></tr></thead>
            <tbody>{s.orders.map(o => (
              <tr key={o.id}><td><b className={o.side === 'long' ? 'up' : 'down'}>{o.side === 'long' ? 'Long' : 'Short'}</b> {o.market} <span className="mute">{num(o.leverage, 0)}x</span></td><td>{o.kind === 'limit' ? 'Limit' : 'Stop'}</td><td>{price(o.market, o.trigger)}</td><td>{usd(o.margin)}</td>
                <td>{o.takeProfit === undefined ? 'None' : price(o.market, o.takeProfit)}, {o.stopLoss === undefined ? 'none' : price(o.market, o.stopLoss)}</td><td>{when(o.createdAt)}</td><td><button className="mini" onClick={() => told(cancelOrder(o))}>Cancel</button></td></tr>
            ))}</tbody></table>
        ) : <p className="empty">No resting orders. Once you place one, you can drag it on the chart.</p>)}
        {tab === 'alerts' && <Alerts />}
        {tab === 'history' && (s.history.length ? <ClosedTable rows={s.history.slice(0, 50)} /> : <p className="empty">Closed positions appear here, with fees and funding taken off.</p>)}
        {tab === 'journal' && (s.journal.length ? (
          <table className="data"><thead><tr><th>Time, UTC</th><th>Tool</th><th>Decision</th><th>Why</th><th>Input</th></tr></thead>
            <tbody>{s.journal.map((j, i) => <tr key={`${j.at}-${i}`}><td>{when(j.at)}</td><td>{j.tool}</td><td className={j.decision === 'denied' || j.decision === 'declined' ? 'down' : ''}>{j.decision}</td><td>{j.why.replaceAll('_', ' ')}</td><td className="clip" title={j.input}>{j.input}</td></tr>)}</tbody></table>
        ) : <p className="empty">Every tool Kastrel calls is written down here, with the decision and the reason.</p>)}
      </div>
    </section>
  )
}

const PositionRow = memo(function PositionRow({ p, open, toggle }: { p: Position; open: boolean; toggle(): void }) {
  const ctx = useSignal(ctxs[coinOf(p.market) as Coin])
  const px = (x: number) => price(p.market, x)
  const margin = p.margin + p.fundingPaid
  const pnl = ctx ? Math.max(0, equityOf(p, ctx.mark)) - margin : null
  const liq = liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
  return (
    <>
      <tr>
        <td><button className="go" onClick={() => view.update(v => ({ ...v, coin: coinOf(p.market) as Coin }))}><b className={p.side === 'long' ? 'up' : 'down'}>{p.side === 'long' ? 'Long' : 'Short'}</b> {p.market}</button> <span className="mute">{num(p.leverage, 0)}x</span>{p.openedBy === 'agent' && <span className="by" role="img" aria-label="Opened by Kastrel" title="Opened by Kastrel"><Logo size={13} /></span>}</td>
        <td>{usd(p.qty * p.entry, 0)} <span className="mute">on {usd(margin, margin < 100 ? 2 : 0)}</span></td>
        <td>{px(p.entry)}</td><td>{ctx ? px(ctx.mark) : '...'}</td>
        <td className="caution">{liq > 0 ? px(liq) : 'None'}{ctx && liq > 0 && <span className="mute away"> {pct(Math.abs(ctx.mark - liq) / ctx.mark)}</span>}</td>
        <td><button className="go" title="Change target and stop" onClick={toggle}>{p.takeProfit === undefined ? 'None' : px(p.takeProfit)}, {p.stopLoss === undefined ? 'none' : px(p.stopLoss)}</button>{p.trail !== undefined && <span className="mute away"> trailing {pct(p.trail, 1)}</span>}</td>
        <td className={pnl === null ? '' : pnl >= 0 ? 'up' : 'down'}>{pnl === null ? '...' : <><b>{signedUsd(pnl)}</b> {signedPct(pnl / margin)}</>}</td>
        <td><span className="acts"><button className="mini" aria-expanded={open} onClick={toggle}>Manage</button><button className="mini" onClick={() => told(closePosition(p.id))}>Close</button></span></td>
      </tr>
      {open && <tr className="manage"><td colSpan={8}><Manage p={p} mark={ctx?.mark} pnl={pnl} done={toggle} /></td></tr>}
    </>
  )
})

const text = (x: number | undefined) => (x === undefined ? '' : String(+x.toPrecision(7)))
const read = (s: string) => (s.trim() ? Number(decimal(s) ?? NaN) : undefined)

/** Everything a position can have done to it, in one line under it. */
function Manage({ p, mark, pnl, done }: { p: Position; mark?: number; pnl: number | null; done(): void }) {
  const [tp, setTp] = useState(text(p.takeProfit))
  const [sl, setSl] = useState(p.trail === undefined ? text(p.stopLoss) : '')
  const [trail, setTrail] = useState(p.trail === undefined ? '' : String(+(p.trail * 100).toFixed(2)))
  const market = MARKETS.get(p.market)!
  const even = breakEven(market, p)
  const ahead = mark !== undefined && (p.side === 'long' ? mark > even : mark < even)

  function save() {
    const target = read(tp)
    const stop = read(sl)
    const far = read(trail)
    if (Number.isNaN(target) || Number.isNaN(stop) || Number.isNaN(far)) return say('Use plain numbers here.', 'bad')
    // an unchanged trail keeps the ground it has already gained
    const same = far !== undefined && p.trail !== undefined && Math.abs(far / 100 - p.trail) < 1e-4
    const r = setStops(p.id, { stopLoss: stop ?? (same ? p.stopLoss : undefined), takeProfit: target, trail: same ? p.trail : far === undefined ? undefined : far / 100 })
    told(r, 'Saved.')
    if (r.ok) done()
  }
  function part(share: number) {
    const whole = p.qty * p.entry * (1 - share) < market.minNotional
    told(closePosition(p.id, 'user', share), whole ? 'What was left would be under $10, so all of it closed.' : undefined)
  }
  return (
    <div className="manage-in">
      <form onSubmit={e => { e.preventDefault(); save() }}>
        <label>Target<input inputMode="decimal" placeholder="None" value={tp} onChange={e => setTp(e.target.value)} /></label>
        <label>Stop<input inputMode="decimal" placeholder={trail ? 'Follows' : 'None'} value={sl} onChange={e => setSl(e.target.value)} /></label>
        <label title="The stop follows the best price at this distance and never moves back">Trail, %<input className="narrow-in" inputMode="decimal" placeholder="Off" value={trail} onChange={e => setTrail(e.target.value)} /></label>
        <button className="mini">Save</button>
      </form>
      <button className="mini" disabled={!ahead} title={ahead ? `Stop at ${price(p.market, even)}, where a close pays back both fees` : 'Possible once the position is in profit after fees'}
        onClick={() => told(setStops(p.id, { stopLoss: even, takeProfit: p.takeProfit }), 'Stop moved to break even.')}>Break even</button>
      <span className="parts"><span className="mute">Close</span>{[0.25, 0.5, 0.75].map(f => <button key={f} className="mini" onClick={() => part(f)}>{f * 100}%</button>)}</span>
      {pnl !== null && mark !== undefined && (
        <button className="icon-btn" title="Share this trade" aria-label="Share this trade" onClick={() => sharing.set({ market: p.market, side: p.side, leverage: p.leverage, entry: p.entry, exit: mark, net: netAt(market, p, mark), margin: p.margin + p.fundingPaid, openedAt: p.openedAt, openedBy: p.openedBy })}>{Icon.share}</button>
      )}
    </div>
  )
}

function Alerts() {
  const list = useSignal(alerts)
  const [asked, setAsked] = useState(false)
  const canAsk = !asked && typeof Notification !== 'undefined' && Notification.permission === 'default'
  if (!list.length) return <p className="empty">No alerts. Pick the bell on the chart and click a price, or ask Kastrel to tell you when price gets somewhere. Alerts ring while Kastrel is open in a tab.</p>
  return (
    <table className="data">
      <thead><tr><th>Market</th><th>When price is</th><th>Note</th><th>Set by</th><th>State</th><th>{canAsk && <button className="mini" title="Also show alerts while you are in another tab" onClick={() => void Notification.requestPermission().then(() => setAsked(true))}>Notify me in other tabs</button>}</th></tr></thead>
      <tbody>{list.map(a => (
        <tr key={a.id}><td>{a.market}</td><td>{a.direction} {price(a.market, a.price)}</td><td className="clip" title={a.note}>{a.note}</td><td>{a.by === 'agent' ? 'Kastrel' : 'You'}</td>
          <td className={a.firedAt ? 'caution' : ''}>{a.firedAt ? `Rang ${when(a.firedAt)} UTC` : 'Waiting'}</td><td><button className="mini" onClick={() => removeAlert(a.id)}>Remove</button></td></tr>
      ))}</tbody>
    </table>
  )
}
