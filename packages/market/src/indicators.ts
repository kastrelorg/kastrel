import type { Candle } from './types.ts'

/*
 * Classic indicators, one value per candle, each using only that candle and earlier ones, so the
 * backtest can read them at any bar without seeing the future. NaN until there is enough history.
 * Periods and smoothing follow the textbook definitions (Wilder for ATR, RSI and ADX).
 */

/** Wilder's average true range. The first `period` values are simple averages so far. */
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

export function sma(xs: number[], period: number): number[] {
  const out: number[] = []
  let sum = 0
  for (let i = 0; i < xs.length; i++) {
    sum += xs[i]
    if (i >= period) sum -= xs[i - period]
    out.push(i >= period - 1 ? sum / period : NaN)
  }
  return out
}

/** Exponential average seeded with the simple average of the first `period` values. NaN inputs are skipped until the first real one. */
export function ema(xs: number[], period: number): number[] {
  const out: number[] = new Array(xs.length).fill(NaN)
  const k = 2 / (period + 1)
  const start = xs.findIndex(x => !Number.isNaN(x))
  if (start < 0 || xs.length - start < period) return out
  let v = 0
  for (let i = start; i < start + period; i++) v += xs[i]
  out[start + period - 1] = v /= period
  for (let i = start + period; i < xs.length; i++) out[i] = v = xs[i] * k + v * (1 - k)
  return out
}

/** Wilder's RSI on closes. 100 when there were no losses in the window, 0 when there were no gains. */
export function rsi(candles: Candle[], period = 14): number[] {
  const out: number[] = new Array(candles.length).fill(NaN)
  let gain = 0
  let loss = 0
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i].c - candles[i - 1].c
    const up = Math.max(d, 0)
    const down = Math.max(-d, 0)
    if (i <= period) {
      gain += up / period
      loss += down / period
      if (i < period) continue
    } else {
      gain = (gain * (period - 1) + up) / period
      loss = (loss * (period - 1) + down) / period
    }
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss)
  }
  return out
}

export interface Macd { macd: number[]; signal: number[]; hist: number[] }

export function macd(candles: Candle[], fast = 12, slow = 26, signalPeriod = 9): Macd {
  const closes = candles.map(c => c.c)
  const f = ema(closes, fast)
  const s = ema(closes, slow)
  const line = closes.map((_, i) => f[i] - s[i])
  const signal = ema(line, signalPeriod)
  return { macd: line, signal, hist: line.map((x, i) => x - signal[i]) }
}

export interface Bands { mid: number[]; upper: number[]; lower: number[] }

/** Bollinger bands: simple average of closes plus and minus `k` population standard deviations. */
export function bollinger(candles: Candle[], period = 20, k = 2): Bands {
  const closes = candles.map(c => c.c)
  const mid = sma(closes, period)
  const upper: number[] = []
  const lower: number[] = []
  for (let i = 0; i < closes.length; i++) {
    if (Number.isNaN(mid[i])) {
      upper.push(NaN)
      lower.push(NaN)
      continue
    }
    let v = 0
    for (let j = i - period + 1; j <= i; j++) v += (closes[j] - mid[i]) ** 2
    const sd = Math.sqrt(v / period)
    upper.push(mid[i] + k * sd)
    lower.push(mid[i] - k * sd)
  }
  return { mid, upper, lower }
}

export interface Dmi { adx: number[]; plusDi: number[]; minusDi: number[] }

/** Wilder's directional movement. ADX above about 20 to 25 is the usual reading for a trending market. */
export function adx(candles: Candle[], period = 14): Dmi {
  const n = candles.length
  const out: Dmi = { adx: new Array(n).fill(NaN), plusDi: new Array(n).fill(NaN), minusDi: new Array(n).fill(NaN) }
  let tr = 0
  let plus = 0
  let minus = 0
  let dxSum = 0
  let adxV = NaN
  for (let i = 1; i < n; i++) {
    const c = candles[i]
    const p = candles[i - 1]
    const t = Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c))
    const upMove = c.h - p.h
    const downMove = p.l - c.l
    const pdm = upMove > downMove && upMove > 0 ? upMove : 0
    const mdm = downMove > upMove && downMove > 0 ? downMove : 0
    if (i <= period) {
      tr += t
      plus += pdm
      minus += mdm
      if (i < period) continue
    } else {
      tr = tr - tr / period + t
      plus = plus - plus / period + pdm
      minus = minus - minus / period + mdm
    }
    const pdi = tr > 0 ? (100 * plus) / tr : 0
    const mdi = tr > 0 ? (100 * minus) / tr : 0
    out.plusDi[i] = pdi
    out.minusDi[i] = mdi
    const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0
    // the first ADX is the plain average of `period` DX values, then Wilder smoothing
    if (i < 2 * period - 1) dxSum += dx
    else if (i === 2 * period - 1) adxV = (dxSum + dx) / period
    else adxV = (adxV * (period - 1) + dx) / period
    out.adx[i] = adxV
  }
  return out
}

/** Volume-weighted average of the typical price, restarting at every UTC midnight (or another anchor). */
export function vwap(candles: Candle[], anchorMs = 86_400_000): number[] {
  const out: number[] = []
  let anchor = NaN
  let pv = 0
  let vol = 0
  for (const c of candles) {
    const a = Math.floor(c.t / anchorMs)
    if (a !== anchor) {
      anchor = a
      pv = 0
      vol = 0
    }
    const typical = (c.h + c.l + c.c) / 3
    pv += typical * c.v
    vol += c.v
    out.push(vol > 0 ? pv / vol : typical)
  }
  return out
}

/** This candle's volume against the average of the `period` candles before it. */
export function relVolume(candles: Candle[], period = 20): number[] {
  const out: number[] = []
  let sum = 0
  for (let i = 0; i < candles.length; i++) {
    out.push(i >= period && sum > 0 ? candles[i].v / (sum / period) : NaN)
    sum += candles[i].v
    if (i >= period) sum -= candles[i - period].v
  }
  return out
}
