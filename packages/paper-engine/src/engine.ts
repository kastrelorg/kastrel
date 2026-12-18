import { walk } from './book.ts'
import { forfeits } from './guards.ts'
import { isLiquidatable, liquidationPrice, pnl, tierFor, worstOf } from './math.ts'
import type { CloseReason, Ctx, EngineEvent, OpenRequest, Order, Side, State } from './types.ts'

// The engine is a pure state machine. One worker owns one market and is the only writer, so
// there is never a race between a user close and a liquidation of the same position.

export const newState = (): State => ({ balances: new Map(), positions: new Map(), orders: new Map() })

const rejected = (at: number, reason: string): EngineEvent => ({ type: 'rejected', at, reason })

/**
 * Worst of spot and mark, then scaled by the depth walk so size pays impact like it would on chain.
 * Closing must always work, so a book that runs out fills at its deepest level instead of failing.
 */
function fillPrice(side: Side, action: 'open' | 'close', ctx: Ctx, notional: number): number | null {
  const { spot, mark, book } = ctx.quote
  const base = worstOf(side, action, spot, mark)
  if (!book) return base
  const buying = (side === 'long') === (action === 'open')
  const w = walk(book, buying, notional)
  if (w) return base * (w.avg / spot)
  if (action === 'open') return null
  const levels = buying ? book.asks : book.bids
  const deepest = levels.at(-1)?.price ?? spot
  return base * (deepest / spot)
}

const wrongSide = (side: Side, fill: number, price: number | undefined, kind: 'tp' | 'sl'): boolean => {
  if (price === undefined) return false
  const above = price > fill
  return side === 'long' ? (kind === 'tp' ? !above : above) : kind === 'tp' ? above : !above
}

export function open(s: State, req: OpenRequest, ctx: Ctx): EngineEvent {
  const { market: m, now } = ctx
  if (req.market !== m.id) return rejected(now, 'wrong_market')
  if (!(req.leverage >= 1 && req.leverage <= m.maxLeverage)) return rejected(now, 'leverage_out_of_range')
  if (!(req.margin > 0)) return rejected(now, 'bad_margin')

  const notional = req.margin * req.leverage
  if (notional < m.minNotional) return rejected(now, 'below_min_notional')
  const tier = tierFor(m, req.leverage)
  if (!tier || notional > tier.maxNotional) return rejected(now, 'above_tier_notional')

  const degen = req.leverage > m.degenFrom
  const fee = degen ? 0 : notional * m.takerFee
  const balance = s.balances.get(req.account) ?? 0
  if (balance < req.margin + fee) return rejected(now, 'insufficient_balance')

  const fill = fillPrice(req.side, 'open', ctx, notional)
  if (fill === null) return rejected(now, 'insufficient_depth')
  if (wrongSide(req.side, fill, req.takeProfit, 'tp')) return rejected(now, 'bad_take_profit')
  if (wrongSide(req.side, fill, req.stopLoss, 'sl')) return rejected(now, 'bad_stop_loss')

  const position = {
    id: ctx.id(),
    account: req.account,
    market: m.id,
    side: req.side,
    qty: notional / fill,
    entry: fill,
    margin: req.margin,
    leverage: req.leverage,
    degen,
    openedAt: now,
    openedBy: req.by,
    takeProfit: req.takeProfit,
    stopLoss: req.stopLoss,
    feesPaid: fee,
    fundingPaid: 0,
    mfe: 0,
    mae: 0,
  }
  // a stop beyond the liquidation price would never fire
  if (req.stopLoss !== undefined) {
    const liq = liquidationPrice(position.side, position.entry, position.qty, position.margin, position.leverage)
    if (position.side === 'long' ? req.stopLoss <= liq : req.stopLoss >= liq) return rejected(now, 'stop_beyond_liquidation')
  }

  s.balances.set(req.account, balance - req.margin - fee)
  s.positions.set(position.id, position)
  return { type: 'opened', at: now, position: { ...position }, fill, fee }
}

export function close(s: State, positionId: string, reason: CloseReason, ctx: Ctx): EngineEvent {
  const { market: m, now } = ctx
  const p = s.positions.get(positionId)
  if (!p || p.market !== m.id) return rejected(now, 'unknown_position')

  const liquidated = reason === 'liquidation'
  const fill = liquidated
    ? liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
    : (fillPrice(p.side, 'close', ctx, p.qty * ctx.quote.spot) as number)

  let gross = pnl(p.side, p.entry, fill, p.qty)
  const forfeited = !liquidated && forfeits(p, m, now, gross)
  if (forfeited) gross = 0

  const fee = liquidated ? 0 : p.degen ? Math.max(0, gross) * m.degenProfitFee : p.qty * fill * m.takerFee
  // isolated margin: a position can lose its margin and nothing more
  const payout = liquidated ? 0 : Math.max(0, p.margin + gross - fee)

  s.balances.set(p.account, (s.balances.get(p.account) ?? 0) + payout)
  s.positions.delete(p.id)
  const final = { ...p, feesPaid: p.feesPaid + fee }
  return { type: 'closed', at: now, position: final, fill, pnl: gross, fee, payout, reason, forfeited }
}

/** Track excursions, then liquidations first, stops second, targets last, then resting orders. */
export function tick(s: State, ctx: Ctx): EngineEvent[] {
  const { market: m, quote, now } = ctx
  const mark = quote.mark
  const events: EngineEvent[] = []
  // a halted market is being pushed around; acting on its price would hand the pusher our users
  if (quote.halted) return events

  for (const p of [...s.positions.values()]) {
    if (p.market !== m.id) continue
    const move = (p.side === 'long' ? mark - p.entry : p.entry - mark) / p.entry
    p.mfe = Math.max(p.mfe, move)
    p.mae = Math.min(p.mae, move)
    const long = p.side === 'long'
    if (isLiquidatable(p, mark)) events.push(close(s, p.id, 'liquidation', ctx))
    else if (p.stopLoss !== undefined && (long ? mark <= p.stopLoss : mark >= p.stopLoss)) events.push(close(s, p.id, 'stop_loss', ctx))
    else if (p.takeProfit !== undefined && (long ? mark >= p.takeProfit : mark <= p.takeProfit)) events.push(close(s, p.id, 'take_profit', ctx))
  }

  for (const o of [...s.orders.values()]) {
    if (o.market !== m.id) continue
    const below = mark <= o.trigger
    const hit = o.kind === 'limit' ? (o.side === 'long' ? below : !below) : o.side === 'long' ? !below : below
    if (!hit) continue
    s.orders.delete(o.id)
    events.push({ type: 'order_triggered', at: now, orderId: o.id })
    events.push(
      open(s, { account: o.account, market: o.market, side: o.side, margin: o.margin, leverage: o.leverage, takeProfit: o.takeProfit, stopLoss: o.stopLoss, by: o.placedBy }, ctx),
    )
  }
  return events
}

/** Orders do not reserve margin; the balance is checked when they trigger. */
export function place(s: State, o: Omit<Order, 'id' | 'createdAt'>, ctx: Ctx): Order | EngineEvent {
  const { market: m, now } = ctx
  if (o.market !== m.id) return rejected(now, 'wrong_market')
  if (!(o.leverage >= 1 && o.leverage <= m.maxLeverage)) return rejected(now, 'leverage_out_of_range')
  if (!(o.trigger > 0 && o.margin > 0)) return rejected(now, 'bad_order')
  const order: Order = { ...o, id: ctx.id(), createdAt: now }
  s.orders.set(order.id, order)
  return order
}

export function cancel(s: State, orderId: string, account: string): boolean {
  const o = s.orders.get(orderId)
  if (!o || o.account !== account) return false
  return s.orders.delete(orderId)
}

/** Positive rate: longs pay. Funding moves margin, which moves the liquidation price with it. */
export function applyFunding(s: State, rate: number, ctx: Ctx): EngineEvent[] {
  const events: EngineEvent[] = []
  for (const p of s.positions.values()) {
    if (p.market !== ctx.market.id) continue
    const amount = rate * ctx.quote.mark * p.qty * (p.side === 'long' ? 1 : -1)
    p.margin -= amount
    p.fundingPaid += amount
    events.push({ type: 'funding', at: ctx.now, positionId: p.id, amount })
  }
  return events
}
