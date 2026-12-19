'use client'
import Link from 'next/link'
import { memo, useState } from 'react'
import { equity as equityOf, liquidationPrice, type Position } from '@kestrel/paper-engine'
import { account, cancelOrder, closePosition, say, setStops, type Result } from '../lib/account.ts'
import { coinOf, num, pct, price, reasonText, signedPct, signedUsd, usd, when } from '../lib/format.ts'
import { ctxs, type Coin } from '../lib/live.ts'
import { useSignal } from '../lib/signal.ts'
import { view } from '../lib/view.ts'
import { ClosedTable } from './ClosedTable.tsx'
import { Logo } from './icons.tsx'

const told = (r: Result) => { if (!r.ok) say(reasonText(r.reason), 'bad') }
type Tab = 'positions' | 'orders' | 'history' | 'journal'

export function BottomTabs() {
  const s = useSignal(account)
  const [tab, setTab] = useState<Tab>('positions')
  const tabs: [Tab, string, number][] = [
    ['positions', 'Positions', s.positions.length], ['orders', 'Orders', s.orders.length], ['history', 'History', s.history.length], ['journal', 'Agent journal', s.journal.length],
  ]
  return (
    <section className="panel bottom" aria-label="Your account">
      <div className="tabs" role="tablist">
        {tabs.map(([id, name, n]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name}{n > 0 && <small>{n}</small>}</button>)}
        <Link className="more" href="/app/history">All history, yours and public</Link>
      </div>
      <div className="scroll" data-agent-target={tab}>
        {tab === 'positions' && (s.positions.length ? (
          <table className="data positions"><thead><tr><th>Market</th><th>Size</th><th>Entry</th><th>Mark</th><th>Liquidation</th><th>Target, stop</th><th>PnL</th><th /></tr></thead>
            <tbody>{s.positions.map(p => <PositionRow key={p.id} p={p} />)}</tbody></table>
        ) : <p className="empty">No open positions.</p>)}
        {tab === 'orders' && (s.orders.length ? (
          <table className="data"><thead><tr><th>Market</th><th>Type</th><th>Price</th><th>Margin</th><th>Placed</th><th /></tr></thead>
            <tbody>{s.orders.map(o => (
              <tr key={o.id}><td><b className={o.side === 'long' ? 'up' : 'down'}>{o.side === 'long' ? 'Long' : 'Short'}</b> {o.market} <span className="mute">{num(o.leverage, 0)}x</span></td><td>{o.kind === 'limit' ? 'Limit' : 'Stop'}</td><td>{price(o.market, o.trigger)}</td><td>{usd(o.margin)}</td><td>{when(o.createdAt)}</td><td><button className="mini" onClick={() => told(cancelOrder(o))}>Cancel</button></td></tr>
            ))}</tbody></table>
        ) : <p className="empty">No resting orders.</p>)}
        {tab === 'history' && (s.history.length ? <ClosedTable rows={s.history.slice(0, 50)} /> : <p className="empty">Closed positions appear here, with fees and funding taken off.</p>)}
        {tab === 'journal' && (s.journal.length ? (
          <table className="data"><thead><tr><th>Time, UTC</th><th>Tool</th><th>Decision</th><th>Why</th><th>Input</th></tr></thead>
            <tbody>{s.journal.map((j, i) => <tr key={`${j.at}-${i}`}><td>{when(j.at)}</td><td>{j.tool}</td><td className={j.decision === 'denied' || j.decision === 'declined' ? 'down' : ''}>{j.decision}</td><td>{j.why.replaceAll('_', ' ')}</td><td className="clip" title={j.input}>{j.input}</td></tr>)}</tbody></table>
        ) : <p className="empty">Every tool Kestrel calls is written down here, with the decision and the reason.</p>)}
      </div>
    </section>
  )
}

const PositionRow = memo(function PositionRow({ p }: { p: Position }) {
  const ctx = useSignal(ctxs[coinOf(p.market) as Coin])
  const [edit, setEdit] = useState<{ tp: string; sl: string } | null>(null)
  const px = (x: number) => price(p.market, x)
  const margin = p.margin + p.fundingPaid
  const pnl = ctx ? Math.max(0, equityOf(p, ctx.mark)) - margin : null
  const liq = liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
  const n = (s: string) => (s.trim() ? Number(s.replaceAll(',', '')) : undefined)
  function save() {
    const tp = n(edit!.tp)
    const sl = n(edit!.sl)
    if (Number.isNaN(tp) || Number.isNaN(sl)) return say('Stop and target must be plain numbers.', 'bad')
    const r = setStops(p.id, sl, tp)
    told(r)
    if (r.ok) setEdit(null)
  }
  return (
    <tr>
      <td><button className="go" onClick={() => view.update(v => ({ ...v, coin: coinOf(p.market) as Coin }))}><b className={p.side === 'long' ? 'up' : 'down'}>{p.side === 'long' ? 'Long' : 'Short'}</b> {p.market}</button> <span className="mute">{num(p.leverage, 0)}x</span>{p.openedBy === 'agent' && <span className="by" role="img" aria-label="Opened by Kestrel" title="Opened by Kestrel"><Logo size={13} /></span>}</td>
      <td>{usd(p.qty * p.entry, 0)} <span className="mute">on {usd(margin)}</span></td>
      <td>{px(p.entry)}</td><td>{ctx ? px(ctx.mark) : '...'}</td>
      <td className="caution">{liq > 0 ? px(liq) : 'None'}{ctx && liq > 0 && <span className="mute away"> {pct(Math.abs(ctx.mark - liq) / ctx.mark)}</span>}</td>
      <td>{edit ? (
        <form className="stops" onSubmit={e => { e.preventDefault(); save() }}>
          <input aria-label="Target" placeholder="Target" value={edit.tp} onChange={e => setEdit({ ...edit, tp: e.target.value })} />
          <input aria-label="Stop" placeholder="Stop" value={edit.sl} onChange={e => setEdit({ ...edit, sl: e.target.value })} />
          <button className="mini">Save</button>
        </form>
      ) : <button className="go" title="Change target and stop" onClick={() => setEdit({ tp: String(p.takeProfit ?? ''), sl: String(p.stopLoss ?? '') })}>{p.takeProfit === undefined ? 'None' : px(p.takeProfit)}, {p.stopLoss === undefined ? 'none' : px(p.stopLoss)}</button>}</td>
      <td className={pnl === null ? '' : pnl >= 0 ? 'up' : 'down'}>{pnl === null ? '...' : <><b>{signedUsd(pnl)}</b> {signedPct(pnl / margin)}</>}</td>
      <td><button className="mini" onClick={() => told(closePosition(p.id))}>Close</button></td>
    </tr>
  )
})
