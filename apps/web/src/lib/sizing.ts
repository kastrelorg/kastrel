import { liquidationPrice, pnl, tierFor, type Market, type Position, type Side } from '@kastrel/paper-engine'

/*
 * How big a trade should be, from what it may cost. The size comes from the distance to the stop;
 * leverage only decides how much margin that size ties up.
 */

export interface Plan { side: Side; entry: number; margin: number; leverage: number; stop?: number; target?: number }
export interface Outcome { /** what a hit on the stop does to the balance, fees included; below zero */ atStop: number | null; atTarget: number | null; /** gain over loss */ ratio: number | null }

/** What the engine takes for a round trip: a fee each way up to 100x, a tenth of a win above it. */
function net(m: Market, p: Plan, exit: number): number {
  const qty = (p.margin * p.leverage) / p.entry
  const gross = (p.side === 'long' ? exit - p.entry : p.entry - exit) * qty
  if (p.leverage > m.degenFrom) return gross > 0 ? gross * (1 - m.degenProfitFee) : gross
  return gross - qty * (p.entry + exit) * m.takerFee
}

export function outcome(m: Market, p: Plan): Outcome {
  const right = (x: number | undefined, up: boolean) => x !== undefined && x > 0 && (up ? x > p.entry : x < p.entry)
  if (!(p.entry > 0 && p.margin > 0 && p.leverage >= 1)) return { atStop: null, atTarget: null, ratio: null }
  const atStop = right(p.stop, p.side === 'short') ? Math.max(-p.margin, net(m, p, p.stop!)) : null
  const atTarget = right(p.target, p.side === 'long') ? net(m, p, p.target!) : null
  return { atStop, atTarget, ratio: atStop !== null && atTarget !== null && atStop < 0 && atTarget > 0 ? atTarget / -atStop : null }
}

export type Sized = { margin: number; limit?: 'balance' | 'size' } | { problem: 'no_stop' | 'too_small' }

/** The margin at which a hit on the stop costs `risk`, at the leverage already chosen. */
export function marginForRisk(m: Market, p: Omit<Plan, 'margin'>, risk: number, free: number): Sized {
  const one = outcome(m, { ...p, margin: 1 })
  if (one.atStop === null) return { problem: 'no_stop' }
  const wanted = risk / -one.atStop
  const bySize = (tierFor(m, p.leverage)?.maxNotional ?? 0) / p.leverage
  // the opening fee comes out of the same balance
  const byBalance = free / (1 + (p.leverage > m.degenFrom ? 0 : p.leverage * m.takerFee))
  const margin = Math.floor(Math.min(wanted, bySize, byBalance) * 100) / 100
  if (margin * p.leverage < m.minNotional) return { problem: 'too_small' }
  return { margin, ...(wanted > Math.min(bySize, byBalance) && { limit: bySize < byBalance ? 'size' as const : 'balance' as const }) }
}

/**
 * The size at which a hit on the stop costs `risk` before fees, on the lowest leverage that reaches it
 * with `maxMargin`. When a limit bites first it is the biggest size that fits. Liquidation always stays
 * clear of the stop.
 */
export function sizeFor(m: Market, a: { side: Side; entry: number; stop: number; risk: number; maxMargin: number; maxLeverage: number }): { margin: number; leverage: number; wanted: number } | undefined {
  const away = Math.abs(a.entry - a.stop)
  const wanted = (a.risk * a.entry) / away
  let size = 0
  let at = 1
  for (let leverage = 1; leverage <= Math.min(a.maxLeverage, m.maxLeverage); leverage++) {
    if (Math.abs(a.entry - liquidationPrice(a.side, a.entry, leverage / a.entry, 1, leverage)) < 1.1 * away) break
    const most = Math.min(wanted, a.maxMargin * leverage, tierFor(m, leverage)?.maxNotional ?? 0)
    if (most > size) [size, at] = [most, leverage]
  }
  const margin = Math.floor(size / at)
  return margin * at >= m.minNotional ? { margin, leverage: at, wanted } : undefined
}

/** What closing all of an open position at `exit` would leave, with everything it already paid. */
export function netAt(m: Market, p: Position, exit: number): number {
  const gross = pnl(p.side, p.entry, exit, p.qty)
  const fee = p.degen ? Math.max(0, gross) * m.degenProfitFee : p.qty * exit * m.takerFee
  return Math.max(0, p.margin + gross - fee) - (p.margin + p.fundingPaid) - p.feesPaid
}

/** The price where a close pays back both fees. */
export function breakEven(m: Market, p: Position): number {
  if (p.degen) return p.entry
  const f = m.takerFee
  return p.side === 'long' ? (p.entry * (1 + f)) / (1 - f) : (p.entry * (1 - f)) / (1 + f)
}
