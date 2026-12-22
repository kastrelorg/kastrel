import {
  applyFunding, equity, liquidationPrice, newVenue, onQuote, scoringEligible,
  type CloseReason, type EngineEvent, type Market, type Order, type Position, type Side, type Venue,
} from '@kastrel/paper-engine'
import type { Candle } from '@kastrel/market'
import type { RiskWatch } from '@kastrel/campaign'

/*
 * The paper account as data: what is stored, how a closed trade is written down, and how the time a
 * tab was closed is made up for. No browser APIs here, so all of it is tested in Node.
 */

export const ME = 'me'

export interface ClosedTrade {
  id: string
  /** the position a partial close was cut from */
  partOf?: string
  market: string
  side: Side
  leverage: number
  degen: boolean
  openedBy: 'user' | 'agent'
  entry: number
  exit: number
  qty: number
  /** margin the user put in, before funding moved it */
  margin: number
  fees: number
  funding: number
  /** what the trade did to the balance, everything included */
  net: number
  /** net over margin */
  roe: number
  openedAt: number
  closedAt: number
  reason: CloseReason
  forfeited: boolean
  /** held and sized like a real trade, so it would count toward a season */
  eligible: boolean
}

export function closedTrade(e: Extract<EngineEvent, { type: 'closed' }>, market: Market): ClosedTrade {
  const p = e.position
  // funding already moved p.margin, and p.feesPaid holds both sides' fees
  const margin = p.margin + p.fundingPaid
  const net = e.payout - margin - (p.feesPaid - e.fee)
  return {
    id: p.id, partOf: p.partOf, market: p.market, side: p.side, leverage: p.leverage, degen: p.degen, openedBy: p.openedBy,
    entry: p.entry, exit: e.fill, qty: p.qty, margin, fees: p.feesPaid, funding: p.fundingPaid,
    net, roe: margin > 0 ? net / margin : 0, openedAt: p.openedAt, closedAt: e.at, reason: e.reason,
    forfeited: e.forfeited, eligible: scoringEligible(p, market, e.at),
  }
}

export interface JournalRow { at: number; tool: string; input: string; decision: 'allowed' | 'asked' | 'denied' | 'approved' | 'declined'; why: string }

export interface Snapshot {
  v: 1
  balance: number
  positions: Position[]
  orders: Order[]
  history: ClosedTrade[]
  journal: JournalRow[]
  watch?: RiskWatch
  worstDrawdown: number
  worstDay: number
  breach?: 'max_drawdown' | 'daily_loss'
  startedAt: number
  /** last time a price was applied; the gap since then is replayed on the next visit */
  seenAt: number
}

export const freshSnapshot = (balance: number, now: number): Snapshot =>
  ({ v: 1, balance, positions: [], orders: [], history: [], journal: [], worstDrawdown: 0, worstDay: 0, startedAt: now, seenAt: now })

export function venueFrom(s: Snapshot): Venue {
  const v = newVenue()
  v.state.balances.set(ME, s.balance)
  for (const p of s.positions) v.state.positions.set(p.id, { ...p })
  for (const o of s.orders) v.state.orders.set(o.id, { ...o })
  if (s.breach) v.out.add(ME)
  return v
}

/** Balance plus what every open position is worth at the given marks. Null while a mark is missing. */
export function accountEquity(balance: number, positions: Position[], mark: (market: string) => number | undefined): number | null {
  let sum = balance
  for (const p of positions) {
    const m = mark(p.market)
    if (m === undefined) return null
    sum += Math.max(0, equity(p, m))
  }
  return sum
}

/** One position is one trade, however many slices it was closed in. */
export const eligibleTrades = (history: ClosedTrade[]): number => new Set(history.filter(t => t.eligible).map(t => t.partOf ?? t.id)).size

/** Opens and closes both count, the way the season measures volume. */
export const eligibleVolume = (history: ClosedTrade[]): number =>
  history.reduce((a, t) => (t.eligible ? a + t.qty * (t.entry + t.exit) : a), 0)

const triggersOf = (v: Venue, market: string): number[] => {
  const out: number[] = []
  for (const p of v.state.positions.values()) {
    if (p.market !== market) continue
    out.push(liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage))
    if (p.stopLoss !== undefined) out.push(p.stopLoss)
    if (p.takeProfit !== undefined) out.push(p.takeProfit)
  }
  for (const o of v.state.orders.values()) if (o.market === market) out.push(o.trigger)
  return out
}

/**
 * Replays the candles a closed tab missed, so shutting the browser never dodges a liquidation and a
 * target is still hit. Inside a candle, price is taken to visit the extreme against the close first.
 * Every trigger on the way is applied at its own price instead of at the candle's end.
 */
export function replay(v: Venue, market: Market, candles: Candle[], barMs: number, funding: { time: number; rate: number }[], id: () => string): EngineEvent[] {
  const events: EngineEvent[] = []
  let f = 0
  const tickAt = (price: number, now: number) =>
    events.push(...onQuote(v, { market, now, id, quote: { spot: price, mark: price, ts: now } }))

  for (const c of candles) {
    while (f < funding.length && funding[f].time <= c.t) {
      events.push(...applyFunding(v.state, funding[f].rate, { market, now: funding[f].time, id, quote: { spot: c.o, mark: c.o, ts: c.t } }))
      f++
    }
    const path = c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c]
    tickAt(path[0], c.t)
    for (let i = 1; i < path.length; i++) {
      const now = c.t + (barMs * i) / path.length
      const to = path[i]
      let at = path[i - 1]
      for (;;) {
        const up = to > at
        const ahead = triggersOf(v, market.id).filter(p => (up ? p > at && p <= to : p < at && p >= to))
        if (!ahead.length) break
        // a hair past the trigger, so rounding can never leave it untouched
        at = (up ? Math.min(...ahead) : Math.max(...ahead)) * (up ? 1 + 1e-9 : 1 - 1e-9)
        tickAt(at, now)
      }
      tickAt(to, now)
    }
  }
  return events
}
