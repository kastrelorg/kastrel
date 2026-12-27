'use client'
import { BIG_CAPS, liquidationPrice, worstOf } from '@kastrel/paper-engine'
import { answerApproval, editPlan, type Approval } from '../lib/agent.ts'
import { coinOf, num, price, signedUsd, usd } from '../lib/format.ts'
import { ctxs, type Coin } from '../lib/live.ts'
import { formOf, isChanged, type PlanForm } from '../lib/plan.ts'
import type { OrderInput } from '../lib/read-chart.ts'
import { useSignal } from '../lib/signal.ts'
import { outcome } from '../lib/sizing.ts'

/** What Kastrel suggests, with its numbers in fields: they are the user's to change until they approve. */
export function OrderCard({ plan, order: o, form }: { plan: Approval; order: OrderInput; form: PlanForm }) {
  const coin = coinOf(o.market) as Coin
  const market = BIG_CAPS[coin]
  const ctx = useSignal(ctxs[coin])
  const was = plan.input as OrderInput
  const entry = o.type === 'market' ? (ctx ? worstOf(o.side, 'open', ctx.mid, ctx.mark) : undefined) : o.price
  const size = o.margin * o.leverage
  const end = entry ? outcome(market, { side: o.side, entry, margin: o.margin, leverage: o.leverage, stop: o.stop_loss, target: o.take_profit }) : null
  const liq = entry ? liquidationPrice(o.side, entry, size / entry, o.margin, o.leverage) : 0

  const field = (name: string, key: keyof PlanForm, hint?: string) => (
    <label className="field"><span>{name}</span><input inputMode="decimal" value={form[key]} placeholder={hint} onChange={e => editPlan({ [key]: e.target.value })} /></label>
  )
  return (
    <>
      <header><b className={o.side === 'long' ? 'up' : 'down'}>{o.side === 'long' ? 'Long' : 'Short'} {o.market}</b><span>{o.type === 'market' ? 'Now, at market' : `${o.type === 'limit' ? 'Limit' : 'Stop'} order`}</span></header>
      <p>{plan.text}</p>
      <div className="fields">
        {field('Margin, $', 'margin')}
        {field('Leverage, x', 'leverage')}
        {field('Stop', 'sl')}
        {field('Target', 'tp', 'Optional')}
        {o.type !== 'market' && field('Price', 'price')}
      </div>
      <dl>
        <div><dt>Size</dt><dd>{usd(size, 0)}</dd></div>
        {end && end.atStop !== null && <div><dt>If the stop is hit</dt><dd className="down">{signedUsd(end.atStop)}</dd></div>}
        {end && end.atTarget !== null && <div><dt>If the target is hit</dt><dd className={end.atTarget >= 0 ? 'up' : 'down'}>{signedUsd(end.atTarget)}{end.ratio !== null && <span className="mute"> {num(end.ratio, 1)} to 1</span>}</dd></div>}
        {liq > 0 && <div><dt>Liquidation</dt><dd className="caution">{price(o.market, liq)}</dd></div>}
        <div><dt>Chance it gives itself</dt><dd>{Math.round(o.confidence * 100)}%</dd></div>
      </dl>
      {isChanged(form, was) && (
        <p className="was">Kastrel suggested {usd(was.margin, 0)} at {was.leverage}x, stop {price(was.market, was.stop_loss)}.<button onClick={() => editPlan(formOf(was))}>Put back</button></p>
      )}
      {plan.problem ? <p className="error" role="alert">{plan.problem}</p> : <small>{plan.reason}</small>}
      <div className="two">
        <button className="btn" onClick={() => void answerApproval(false)}>Decline</button>
        <button className="btn primary" disabled={!!plan.problem} onClick={() => void answerApproval(true)}>Approve</button>
      </div>
    </>
  )
}
