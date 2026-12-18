import type { Candle } from './types.ts'

/** Wilder's average true range, one value per candle. The first `period` values are simple averages so far. */
export function atr(candles: Candle[], period = 14): number[] {
  const out: number[] = []
  let avg = 0
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]
    const prev = i > 0 ? candles[i - 1].c : c.o
    const tr = Math.max(c.h - c.l, Math.abs(c.h - prev), Math.abs(c.l - prev))
    avg = i < period ? (avg * i + tr) / (i + 1) : (avg * (period - 1) + tr) / period
    out.push(avg)
  }
  return out
}
