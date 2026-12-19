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

/** Where the close sits in the range of the last `period` candles, 0 to 100, smoothed twice. */
export function stochastic(candles: Candle[], period = 14, smooth = 3, signal = 3): { k: number[]; d: number[] } {
  const pad = (xs: number[], n: number): number[] => [...new Array(Math.min(n, candles.length)).fill(NaN), ...xs]
  const raw: number[] = []
  for (let i = period - 1; i < candles.length; i++) {
    const [hh, ll] = range(candles, i, period)
    raw.push(hh > ll ? (100 * (candles[i].c - ll)) / (hh - ll) : 50)
  }
  const k = sma(raw, smooth)
  const d = sma(k.slice(smooth - 1), signal)
  return { k: pad(k, period - 1), d: pad(d, period + smooth - 2) }
}

function range(candles: Candle[], i: number, n: number): [number, number] {
  let hh = -Infinity
  let ll = Infinity
  for (let j = i - n + 1; j <= i; j++) {
    hh = Math.max(hh, candles[j].h)
    ll = Math.min(ll, candles[j].l)
  }
  return [hh, ll]
}

/** A stop line that trails price by `mult` average ranges and changes side when a close goes through it. */
export function supertrend(candles: Candle[], period = 10, mult = 3): { line: number[]; dir: number[] } {
  const n = candles.length
  const line: number[] = new Array(n).fill(NaN)
  const dir: number[] = new Array(n).fill(NaN)
  const a = atr(candles, period)
  let upper = NaN
  let lower = NaN
  let up = true
  for (let i = period; i < n; i++) {
    const { h, l, c } = candles[i]
    const before = candles[i - 1].c
    const top = (h + l) / 2 + mult * a[i]
    const bottom = (h + l) / 2 - mult * a[i]
    // each band only moves toward price, until price closes through it
    upper = Number.isNaN(upper) || top < upper || before > upper ? top : upper
    lower = Number.isNaN(lower) || bottom > lower || before < lower ? bottom : lower
    up = up ? c >= lower : c > upper
    line[i] = up ? lower : upper
    dir[i] = up ? 1 : -1
  }
  return { line, dir }
}

/** Candles the cloud is drawn ahead of the one it was computed on. */
export const ICHIMOKU_SHIFT = 26

export interface Ichimoku { conversion: number[]; base: number[]; spanA: number[]; spanB: number[] }

/** Spans are returned at the candle they are computed on; whoever draws them moves them ahead. */
export function ichimoku(candles: Candle[], fast = 9, mid = 26, slow = 52): Ichimoku {
  const middle = (n: number) => candles.map((_, i) => {
    if (i < n - 1) return NaN
    const [hh, ll] = range(candles, i, n)
    return (hh + ll) / 2
  })
  const conversion = middle(fast)
  const base = middle(mid)
  return { conversion, base, spanA: conversion.map((x, i) => (x + base[i]) / 2), spanB: middle(slow) }
}

const DAY = 86_400_000
export interface Pivots { p: number[]; r1: number[]; s1: number[]; r2: number[]; s2: number[]; high: number[]; low: number[] }

/**
 * Classic pivot points, with the high and low they come from: the previous UTC day, or the previous
 * week (from Monday) when the candles are a day long. NaN while the period before is not complete
 * in the data, because half a day would give levels nobody else has.
 */
export function pivots(candles: Candle[], barMs: number): Pivots {
  const weekly = barMs >= DAY
  const span = weekly ? 7 * DAY : DAY
  // 1 January 1970 was a Thursday, so weeks from Monday start four days later
  const offset = weekly ? 4 * DAY : 0
  const out: Pivots = { p: [], r1: [], s1: [], r2: [], s2: [], high: [], low: [] }
  let period = NaN
  let now: { h: number; l: number; c: number; whole: boolean } | undefined
  let last: typeof now
  for (const c of candles) {
    const id = Math.floor((c.t - offset) / span)
    if (id !== period) {
      last = id === period + 1 && now?.whole ? now : undefined
      now = { h: c.h, l: c.l, c: c.c, whole: (c.t - offset) % span === 0 }
      period = id
    } else now = { ...now!, h: Math.max(now!.h, c.h), l: Math.min(now!.l, c.l), c: c.c }
    const p = last ? (last.h + last.l + last.c) / 3 : NaN
    const size = last ? last.h - last.l : NaN
    out.p.push(p)
    out.r1.push(last ? 2 * p - last.l : NaN)
    out.s1.push(last ? 2 * p - last.h : NaN)
    out.r2.push(p + size)
    out.s2.push(p - size)
    out.high.push(last?.h ?? NaN)
    out.low.push(last?.l ?? NaN)
  }
  return out
}
