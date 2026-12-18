import type { Swing } from './structure.ts'
import type { Candle } from './types.ts'

/*
 * Liquidity: resting stops sit just past obvious swing highs and lows. A sweep is price running
 * those stops and failing to hold beyond them. Defined mechanically so it can be tested:
 *
 *   sell-side sweep of swing low L: a candle trades below L - minPen * ATR, and a candle closes
 *   back above L within `reclaim` candles (the sweeping candle counts). A low taken without a
 *   reclaim is a break, not a sweep. Each swing can be taken once.
 */

export interface Sweep {
  id: string
  /** sell_side takes lows (bullish once reclaimed), buy_side takes highs (bearish) */
  side: 'sell_side' | 'buy_side'
  swingId: string
  level: number
  /** candle that traded through the level */
  index: number
  /** candle whose close reclaimed it; the sweep is only known from here on */
  reclaimedAt: number
  /** furthest price reached beyond the level */
  extreme: number
}

export interface SweepOptions {
  minPen: number
  reclaim: number
}

export const DEFAULT_SWEEP: SweepOptions = { minPen: 0.1, reclaim: 3 }

export function findSweeps(candles: Candle[], swings: Swing[], a: number[], o: SweepOptions = DEFAULT_SWEEP): Sweep[] {
  const out: Sweep[] = []
  const live: Swing[] = []
  let k = 0
  for (let j = 0; j < candles.length; j++) {
    while (k < swings.length && swings[k].confirmedAt <= j) live.push(swings[k++])
    const c = candles[j]
    const pen = o.minPen * a[j]
    for (let s = live.length - 1; s >= 0; s--) {
      const w = live[s]
      const low = w.kind === 'low'
      if (low ? c.l >= w.price - pen : c.h <= w.price + pen) continue
      live.splice(s, 1)
      let extreme = low ? c.l : c.h
      for (let r = j; r < Math.min(candles.length, j + o.reclaim); r++) {
        extreme = low ? Math.min(extreme, candles[r].l) : Math.max(extreme, candles[r].h)
        if (low ? candles[r].c > w.price : candles[r].c < w.price) {
          out.push({ id: `sw:${Math.floor(c.t / 1000)}:${w.id}`, side: low ? 'sell_side' : 'buy_side', swingId: w.id, level: w.price, index: j, reclaimedAt: r, extreme })
          break
        }
      }
    }
  }
  return out.sort((x, y) => x.reclaimedAt - y.reclaimedAt)
}

/** Where the close of candle `i` sits in the high-low range of the `lookback` candles ending there: 0 at the low, 1 at the high. Below 0.5 is discount, above is premium. */
export function rangePosition(candles: Candle[], i: number, lookback = 50): number {
  let hi = -Infinity
  let lo = Infinity
  for (let j = Math.max(0, i - lookback + 1); j <= i; j++) {
    hi = Math.max(hi, candles[j].h)
    lo = Math.min(lo, candles[j].l)
  }
  return hi > lo ? (candles[i].c - lo) / (hi - lo) : 0.5
}
