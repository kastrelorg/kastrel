import { atr } from './indicators.ts'
import type { Candle } from './types.ts'

/*
 * Fibonacci retracement of the biggest recent move. The levels are a convention many traders share,
 * not something that was ever measured here, so nothing in the product may call them an edge.
 */

export interface LegPoint { index: number; time: number; price: number }
export interface Leg { dir: 'up' | 'down'; from: LegPoint; to: LegPoint }

/** Share of the move given back. Below zero is past the end of the move, where targets sit. */
export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const
export const FIB_TARGETS = [-0.272, -0.618] as const
/** the part of a pullback most people watch */
export const FIB_ZONE = [0.5, 0.618] as const

export const fibPrice = (leg: { from: { price: number }; to: { price: number } }, r: number) => leg.to.price + (leg.from.price - leg.to.price) * r

/** How much of the move a price has given back: 0 at its end, 1 back at its start. */
export const givenBack = (leg: Leg, price: number) => (leg.to.price - price) / (leg.to.price - leg.from.price)

/**
 * From the lowest low to the highest high of the last `bars` candles, in the order they came.
 * Null when the range is too small to call a move.
 */
export function lastLeg(candles: Candle[], bars = 120, minAtr = 3): Leg | null {
  const start = Math.max(0, candles.length - bars)
  let hi = start
  let lo = start
  for (let i = start; i < candles.length; i++) {
    if (candles[i].h > candles[hi].h) hi = i
    if (candles[i].l < candles[lo].l) lo = i
  }
  if (hi === lo || candles[hi].h - candles[lo].l < minAtr * atr(candles.slice(-200)).at(-1)!) return null
  const high = { index: hi, time: candles[hi].t, price: candles[hi].h }
  const low = { index: lo, time: candles[lo].t, price: candles[lo].l }
  return lo < hi ? { dir: 'up', from: low, to: high } : { dir: 'down', from: high, to: low }
}
