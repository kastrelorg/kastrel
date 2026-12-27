'use client'
import { useState } from 'react'
import { BIG_CAPS, liquidationPrice, tierFor, worstOf } from '@kastrel/paper-engine'
import { access, account, equityNow, openPosition, placeOrder, say } from '../lib/account.ts'
import { followTicket, limits, placedByHand, suggestTicket } from '../lib/agent.ts'
import { decimal } from '../lib/amount.ts'
import { num, price, reasonText, signedUsd, usd } from '../lib/format.ts'
import { ctxs } from '../lib/live.ts'
import { marginForRisk, outcome } from '../lib/sizing.ts'
import { useSignal } from '../lib/signal.ts'
import { ticket, view, type TicketForm } from '../lib/view.ts'
import { Logo } from './icons.tsx'

const MAX = 2000
/** shares of equity a stop may cost, as buttons */
const RISKS = [0.0025, 0.005, 0.01, 0.02]
// the slider moves in steps of feel, not of number: 1x to 2000x on a log scale
const toSlide = (lev: number) => (Math.log(Math.max(1, Math.min(MAX, lev))) / Math.log(MAX)) * 100
const fromSlide = (s: number) => {
  const x = Math.exp((s / 100) * Math.log(MAX))
  return x < 20 ? Math.round(x) : x < 200 ? Math.round(x / 5) * 5 : Math.round(x / 50) * 50
}
const read = (s: string): number | undefined => {
  const x = decimal(s)
  return x === null ? undefined : Number(x)
}

export function Ticket() {
  const { coin } = useSignal(view)
  const t = useSignal(ticket)
  const ctx = useSignal(ctxs[coin])
  const s = useSignal(account)
  const who = useSignal(access)
  const { killSwitch } = useSignal(limits)
  const [error, setError] = useState('')
  const [tip, setTip] = useState('')
  const market = BIG_CAPS[coin]
  const set = (c: Partial<TicketForm>) => {
    setError('')
    setTip('')
    ticket.update(x => ({ ...x, ...c }))
    followTicket(market.id, ticket.get())
  }

  const margin = read(t.margin) ?? 0
  const leverage = read(t.leverage) ?? 0
  const trigger = read(t.price)
  const entry = t.type === 'market' ? (ctx ? worstOf(t.side, 'open', ctx.mid, ctx.mark) : undefined) : trigger
  const notional = margin * leverage
  const degen = leverage > market.degenFrom
  const fee = degen ? 0 : notional * market.takerFee
  const liq = entry && margin > 0 && leverage >= 1 ? liquidationPrice(t.side, entry, notional / entry, margin, leverage) : undefined
  const cap = tierFor(market, leverage)?.maxNotional
  const px = (x: number) => price(market.id, x)
  const plan = { side: t.side, entry: entry ?? 0, margin, leverage, stop: read(t.sl), target: read(t.tp) }
  const end = outcome(market, plan)
  const stopSet = outcome(market, { ...plan, margin: 1 }).atStop !== null

  function risk(share: number) {
    const equity = equityNow()
    if (equity === null) return setError(reasonText('no_price'))
    const r = marginForRisk(market, plan, equity * share, s.balance)
    if ('problem' in r) return setError(r.problem === 'no_stop' ? 'Set a stop first. The size comes from how far away it is.' : 'At this distance the position would be under $10. Move the stop closer or risk more.')
    set({ margin: String(r.margin) })
    if (r.limit) say(r.limit === 'balance' ? 'Your free balance is smaller than that. Raise the leverage to reach it.' : 'That is over the size limit for this leverage, so I filled in the most it allows.')
  }

  function submit() {
    const sl = read(t.sl)
    const tp = read(t.tp)
    if ((t.sl.trim() && sl === undefined) || (t.tp.trim() && tp === undefined)) return setError('Stop and target must be plain numbers.')
    const req = { market: market.id, side: t.side, margin, leverage, stopLoss: sl, takeProfit: tp, by: 'user' as const }
    const r = t.type === 'market' ? openPosition(req) : placeOrder({ ...req, kind: t.type, trigger: trigger ?? 0 })
    if (!r.ok) return setError(reasonText(r.reason))
    setError('')
    setTip('')
    placedByHand(market.id)
    say(t.type === 'market' ? `Opened ${t.side} ${market.id}` : `Placed a ${t.type} order at ${px(trigger!)}`)
  }

  return (
    <section className="panel ticket" aria-label="Order ticket">
      <div className="sides" data-agent-target="order.side">
        <button className="long" aria-pressed={t.side === 'long'} onClick={() => set({ side: 'long' })}>Long</button>
        <button className="short" aria-pressed={t.side === 'short'} onClick={() => set({ side: 'short' })}>Short</button>
      </div>
      <div className="tabs small" role="tablist" data-agent-target="order.type">
        {(['market', 'limit', 'stop'] as const).map(k => (
          <button key={k} role="tab" aria-selected={t.type === k} onClick={() => set({ type: k })}>{k[0].toUpperCase() + k.slice(1)}</button>
        ))}
        <span className="free">Free <b>{usd(s.balance, 0)}</b></span>
      </div>

      <div className="fields">
        {t.type !== 'market' && (
          <label className="field wide" data-agent-target="order.price"><span>{t.type === 'limit' ? 'Limit price' : 'Trigger price'}</span>
            <input inputMode="decimal" value={t.price} placeholder={ctx ? px(ctx.mark) : ''} onChange={e => set({ price: e.target.value })} /></label>
        )}
        <label className="field" data-agent-target="order.margin"><span>Margin, $</span>
          <input inputMode="decimal" value={t.margin} onChange={e => set({ margin: e.target.value })} /></label>
        <label className="field" data-agent-target="order.leverage"><span>Leverage, x</span>
          <input inputMode="decimal" value={t.leverage} onChange={e => set({ leverage: e.target.value })} /></label>
        <input className="slide" type="range" min="0" max="100" step="0.5" aria-label="Leverage" value={toSlide(leverage || 1)}
          style={{ '--at': `${toSlide(leverage || 1)}%` } as React.CSSProperties} onChange={e => set({ leverage: String(fromSlide(+e.target.value)) })} />
        <label className="field" data-agent-target="order.tp"><span>Target</span>
          <input inputMode="decimal" value={t.tp} placeholder="Optional" onChange={e => set({ tp: e.target.value })} /></label>
        <label className="field" data-agent-target="order.sl"><span>Stop</span>
          <input inputMode="decimal" value={t.sl} placeholder="Optional" onChange={e => set({ sl: e.target.value })} /></label>
      </div>

      <div className="risk" role="group" aria-label="Size from risk" title={stopSet ? 'Fills in the margin so that a hit on your stop costs this share of your equity' : 'Set a stop first'}>
        <span>Risk</span>
        {RISKS.map(r => <button key={r} className="mini" disabled={!stopSet} onClick={() => risk(r)}>{num(r * 100, r < 0.005 ? 2 : r < 0.01 ? 1 : 0)}%</button>)}
      </div>
      <button className="suggest" disabled={killSwitch || who !== 'ready'} title="Kastrel fills in a stop and a size for the side you picked. You can change all of it." onClick={() => { setTip(''); void suggestTicket().then(setTip) }}><Logo size={15} />Suggest a size and stop</button>
      {tip && <p className="hint">{tip}</p>}

      <dl className="sum">
        <div><dt>Size</dt><dd className={cap !== undefined && notional > cap ? 'down' : ''}>{usd(notional, 0)}{cap !== undefined && <span className="mute"> of {usd(cap, 0)}</span>}</dd></div>
        <div><dt>Liquidation</dt><dd className="caution">{liq && liq > 0 ? `${px(liq)}` : 'None'}{liq && liq > 0 && entry ? <span className="mute"> {num((Math.abs(entry - liq) / entry) * 100, 2)}%</span> : ''}</dd></div>
        <div><dt>Fee</dt><dd>{degen ? '10% of profit' : usd(fee)}</dd></div>
        {end.atStop !== null && <div><dt>If the stop is hit</dt><dd className="down">{signedUsd(end.atStop)}</dd></div>}
        {end.atTarget !== null && <div><dt>If the target is hit</dt><dd className={end.atTarget >= 0 ? 'up' : 'down'}>{signedUsd(end.atTarget)}{end.ratio !== null && <span className="mute"> {num(end.ratio, 1)} to 1</span>}</dd></div>}
      </dl>
      {degen && <p className="hint">Above 100x there is no opening fee, but a win closed within a minute does not count.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className={`btn submit ${t.side}`} disabled={who !== 'ready' || !!s.breach} onClick={submit}>
        {s.breach ? 'This run is over' : `${t.type === 'market' ? (t.side === 'long' ? 'Buy, long' : 'Sell, short') : 'Place'} ${coin}`}
      </button>
    </section>
  )
}
