import type { Market, Position, RiskTier, Side } from './types.ts'

/** 0.5% up to 100x, then half the initial margin, so liquidation always sits inside the margin. */
export const maintenanceRate = (leverage: number): number => Math.min(0.005, 0.5 / leverage)

/** Mark price where equity equals maintenance, for the margin the position holds right now. */
export function liquidationPrice(side: Side, entry: number, qty: number, margin: number, leverage: number): number {
  const m = maintenanceRate(leverage)
  return side === 'long'
    ? (entry * qty - margin) / (qty * (1 - m))
    : (entry * qty + margin) / (qty * (1 + m))
}

export const pnl = (side: Side, entry: number, exit: number, qty: number): number =>
  (side === 'long' ? exit - entry : entry - exit) * qty

export const equity = (p: Position, mark: number): number => p.margin + pnl(p.side, p.entry, mark, p.qty)

export const isLiquidatable = (p: Position, mark: number): boolean =>
  equity(p, mark) <= maintenanceRate(p.leverage) * mark * p.qty

export const tierFor = (market: Market, leverage: number): RiskTier | undefined =>
  market.tiers.find(t => leverage <= t.maxLeverage)

/**
 * Buying (open long, close short) fills at the higher of spot and mark, selling at the lower.
 * A lagging mark can then never be traded against, which is most of what latency bots live on.
 */
export function worstOf(side: Side, action: 'open' | 'close', spot: number, mark: number): number {
  const buying = (side === 'long') === (action === 'open')
  return buying ? Math.max(spot, mark) : Math.min(spot, mark)
}

/** Hourly funding from paper open interest skew. Positive means longs pay shorts. */
export function fundingRate(oiLong: number, oiShort: number, cap = 0.0005): number {
  const total = oiLong + oiShort
  return total > 0 ? (cap * (oiLong - oiShort)) / total : 0
}
