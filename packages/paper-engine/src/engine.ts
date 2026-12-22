import { walk } from './book.ts'
import { forfeits } from './guards.ts'
import { isLiquidatable, liquidationPrice, pnl, tierFor, worstOf } from './math.ts'
import type { CloseReason, Ctx, EngineEvent, Market, OpenRequest, Order, Position, Side, State, StopChange } from './types.ts'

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

/**
 * Takes a share off a position as a trade of its own, with its share of margin, fees and funding, so
 * history adds up. What stays keeps its id and its liquidation price.
 */
function split(p: Position, fraction: number, id: string): Position {
  const cut = (x: number) => x * fraction
  const part = { ...p, id, partOf: p.partOf ?? p.id, qty: cut(p.qty), margin: cut(p.margin), feesPaid: cut(p.feesPaid), fundingPaid: cut(p.fundingPaid) }
  p.qty -= part.qty
  p.margin -= part.margin
  p.feesPaid -= part.feesPaid
  p.fundingPaid -= part.fundingPaid
  return part
}

/** Closes all of a position, or a share of it. A rest too small to be a position closes with it. */
export function close(s: State, positionId: string, reason: CloseReason, ctx: Ctx, fraction = 1): EngineEvent {
  const { market: m, now } = ctx
  const held = s.positions.get(positionId)
  if (!held || held.market !== m.id) return rejected(now, 'unknown_position')
  if (!(fraction > 0 && fraction <= 1)) return rejected(now, 'bad_fraction')
  const whole = held.qty * held.entry * (1 - fraction) < m.minNotional
  const p = whole ? held : split(held, fraction, ctx.id())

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
  if (whole) s.positions.delete(p.id)
  const final = { ...p, feesPaid: p.feesPaid + fee }
  return { type: 'closed', at: now, position: final, fill, pnl: gross, fee, payout, reason, forfeited }
}

const trailed = (side: Side, mark: number, trail: number) => mark * (side === 'long' ? 1 - trail : 1 + trail)

/** Replaces stop, target and trail. Returns why not, or null when it is done. */
export function setStops(s: State, positionId: string, c: StopChange, ctx: Ctx): string | null {
  const p = s.positions.get(positionId)
  if (!p || p.market !== ctx.market.id) return 'unknown_position'
  const { mark } = ctx.quote
  const long = p.side === 'long'
  if (c.trail !== undefined && !(c.trail >= 0.0005 && c.trail <= 0.5)) return 'bad_trail'
  const start = c.trail === undefined ? undefined : trailed(p.side, mark, c.trail)
  const stopLoss = start === undefined ? c.stopLoss : c.stopLoss === undefined ? start : long ? Math.max(start, c.stopLoss) : Math.min(start, c.stopLoss)
  if (wrongSide(p.side, mark, stopLoss, 'sl')) return 'bad_stop_loss'
  if (wrongSide(p.side, mark, c.takeProfit, 'tp')) return 'bad_take_profit'
  if (stopLoss !== undefined) {
    const liq = liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
    if (long ? stopLoss <= liq : stopLoss >= liq) return 'stop_beyond_liquidation'
  }
  p.stopLoss = stopLoss
  p.takeProfit = c.takeProfit
  p.trail = c.trail
  return null
}

/** May this order open now? 'wait' leaves it resting, any other text drops it with that reason. */
export type Gate = (o: Order, soFar: EngineEvent[]) => 'wait' | (string & {}) | null

/** Track excursions, then liquidations first, stops second, targets last, then resting orders. */
export function tick(s: State, ctx: Ctx, gate: Gate = () => null): EngineEvent[] {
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
    if (p.trail !== undefined) {
      const next = trailed(p.side, mark, p.trail)
      if (p.stopLoss === undefined || (long ? next > p.stopLoss : next < p.stopLoss)) p.stopLoss = next
    }
    if (isLiquidatable(p, mark)) events.push(close(s, p.id, 'liquidation', ctx))
    else if (p.stopLoss !== undefined && (long ? mark <= p.stopLoss : mark >= p.stopLoss)) events.push(close(s, p.id, 'stop_loss', ctx))
    else if (p.takeProfit !== undefined && (long ? mark >= p.takeProfit : mark <= p.takeProfit)) events.push(close(s, p.id, 'take_profit', ctx))
  }

  for (const o of [...s.orders.values()]) {
    if (o.market !== m.id) continue
    const below = mark <= o.trigger
    const hit = o.kind === 'limit' ? (o.side === 'long' ? below : !below) : o.side === 'long' ? !below : below
    if (!hit) continue
    const no = gate(o, events)
    if (no === 'wait') continue
    s.orders.delete(o.id)
    events.push({ type: 'order_triggered', at: now, orderId: o.id })
    events.push(
      no ? rejected(now, no) : open(s, { account: o.account, market: o.market, side: o.side, margin: o.margin, leverage: o.leverage, takeProfit: o.takeProfit, stopLoss: o.stopLoss, by: o.placedBy }, ctx),
    )
  }
  return events
}

type Resting = Omit<Order, 'id' | 'createdAt'>

/** What would make the order fail when it triggers is said now, while the user can still fix it. */
function badOrder(o: Resting, m: Market): string | null {
  if (o.market !== m.id) return 'wrong_market'
  if (!(o.leverage >= 1 && o.leverage <= m.maxLeverage)) return 'leverage_out_of_range'
  if (!(o.trigger > 0 && o.margin > 0)) return 'bad_order'
  const notional = o.margin * o.leverage
  if (notional < m.minNotional) return 'below_min_notional'
  if (notional > (tierFor(m, o.leverage)?.maxNotional ?? 0)) return 'above_tier_notional'
  if (wrongSide(o.side, o.trigger, o.takeProfit, 'tp')) return 'bad_take_profit'
  if (wrongSide(o.side, o.trigger, o.stopLoss, 'sl')) return 'bad_stop_loss'
  if (o.stopLoss !== undefined) {
    const liq = liquidationPrice(o.side, o.trigger, notional / o.trigger, o.margin, o.leverage)
    if (o.side === 'long' ? o.stopLoss <= liq : o.stopLoss >= liq) return 'stop_beyond_liquidation'
  }
  return null
}

/** Moves a resting order to another price. Returns why not, or null when it is done. */
export function move(s: State, orderId: string, account: string, trigger: number, m: Market): string | null {
  const o = s.orders.get(orderId)
  if (!o || o.account !== account) return 'unknown_order'
  const bad = badOrder({ ...o, trigger }, m)
  if (!bad) s.orders.set(orderId, { ...o, trigger })
  return bad
}

/** Orders do not reserve margin; the balance is checked when they trigger. */
export function place(s: State, o: Resting, ctx: Ctx): Order | EngineEvent {
  const { market: m, now } = ctx
  const bad = badOrder(o, m)
  if (bad) return rejected(now, bad)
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
