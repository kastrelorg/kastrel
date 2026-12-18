import { atr } from './indicators.ts'
import type { Candle } from './types.ts'

/*
 * Deterministic market structure. The agent reasons over these numbers and cites their ids when it
 * draws, instead of guessing levels from pixels. Everything here is causal: a swing is only known
 * `pivot` bars after it forms, and a break only uses swings known by the bar that breaks them, so
 * the backtest can call this on a growing window without seeing the future.
 */

export type Dir = 'up' | 'down'

export interface Swing { id: string; kind: 'high' | 'low'; index: number; time: number; price: number; confirmedAt: number }
export interface Break { id: string; kind: 'bos' | 'choch'; dir: Dir; index: number; time: number; level: number; swingId: string }
export interface Level { id: string; price: number; touches: number; firstIndex: number; lastIndex: number; formedAt: number; role: 'support' | 'resistance' }
export interface Flip { id: string; kind: 'rbs' | 'sbr'; levelId: string; price: number; brokeAt: number; index: number; time: number }
export interface Gap { id: string; dir: Dir; top: number; bottom: number; index: number; time: number; filledAt?: number }

export interface Structure {
  trend: Dir | 'none'
  atr: number
  swings: Swing[]
  breaks: Break[]
  /** strongest levels, highest price first */
  levels: Level[]
  flips: Flip[]
  gaps: Gap[]
}

export interface StructureOptions {
  /** bars on each side a swing must exceed */
  pivot: number
  /** swing prices closer than this many ATRs form one level */
  levelTol: number
  maxLevels: number
  /** gaps smaller than this many ATRs are noise */
  minGap: number
  atrPeriod: number
}

export const DEFAULT_STRUCTURE: StructureOptions = { pivot: 3, levelTol: 0.35, maxLevels: 8, minGap: 0.1, atrPeriod: 14 }

const sec = (t: number) => Math.floor(t / 1000)

export function findSwings(candles: Candle[], pivot: number): Swing[] {
  const out: Swing[] = []
  for (let i = pivot; i < candles.length - pivot; i++) {
    const c = candles[i]
    let high = true
    let low = true
    for (let k = 1; k <= pivot && (high || low); k++) {
      const left = candles[i - k]
      const right = candles[i + k]
      // strict on the left, inclusive on the right, so a flat top counts once
      if (!(c.h > left.h && c.h >= right.h)) high = false
      if (!(c.l < left.l && c.l <= right.l)) low = false
    }
    if (high) out.push({ id: `sh:${sec(c.t)}`, kind: 'high', index: i, time: c.t, price: c.h, confirmedAt: i + pivot })
    if (low) out.push({ id: `sl:${sec(c.t)}`, kind: 'low', index: i, time: c.t, price: c.l, confirmedAt: i + pivot })
  }
  return out
}

/** A close beyond the last known swing. Against the running trend it is a change of character. */
export function findBreaks(candles: Candle[], swings: Swing[]): { breaks: Break[]; trend: Dir | 'none' } {
  const breaks: Break[] = []
  let trend: Dir | 'none' = 'none'
  let hi: Swing | null = null
  let lo: Swing | null = null
  let k = 0
  for (let j = 0; j < candles.length; j++) {
    while (k < swings.length && swings[k].confirmedAt <= j) {
      const s = swings[k++]
      if (s.kind === 'high') hi = s
      else lo = s
    }
    const { c, t } = candles[j]
    if (hi && c > hi.price) {
      const kind = trend === 'down' ? 'choch' : 'bos'
      breaks.push({ id: `${kind}:${sec(t)}`, kind, dir: 'up', index: j, time: t, level: hi.price, swingId: hi.id })
      trend = 'up'
      hi = null
    } else if (lo && c < lo.price) {
      const kind = trend === 'up' ? 'choch' : 'bos'
      breaks.push({ id: `${kind}:${sec(t)}`, kind, dir: 'down', index: j, time: t, level: lo.price, swingId: lo.id })
      trend = 'down'
      lo = null
    }
  }
  return { breaks, trend }
}

function clusterLevels(candles: Candle[], swings: Swing[], tol: number): Level[] {
  const sorted = [...swings].sort((a, b) => a.price - b.price)
  const groups: Swing[][] = []
  for (const s of sorted) {
    const g = groups.at(-1)
    const mean = g ? g.reduce((sum, x) => sum + x.price, 0) / g.length : 0
    if (g && s.price - mean <= tol) g.push(s)
    else groups.push([s])
  }
  const last = candles.at(-1)!.c
  return groups.map(g => {
    const price = g.reduce((sum, x) => sum + x.price, 0) / g.length
    const first = g.reduce((a, b) => (a.index <= b.index ? a : b))
    return {
      id: `lv:${sec(first.time)}`,
      price,
      touches: g.length,
      firstIndex: first.index,
      lastIndex: Math.max(...g.map(x => x.index)),
      formedAt: Math.min(...g.map(x => x.confirmedAt)),
      role: last >= price ? 'support' : 'resistance',
    }
  })
}

/**
 * Resistance becomes support (RBS) when price closes through a level, comes back to it and holds;
 * SBR is the mirror. A close back through the level before the retest cancels the break.
 */
function findFlips(candles: Candle[], level: Level, a: number[], tolK: number): Flip[] {
  const out: Flip[] = []
  const p = level.price
  let side = Math.sign(candles[level.formedAt]?.c - p) || -1
  let broke = -1
  for (let j = level.formedAt + 1; j < candles.length; j++) {
    const { c, h, l, t } = candles[j]
    const tol = tolK * a[j]
    if (broke < 0) {
      if (side < 0 && c > p + tol) { broke = j; side = 1 }
      else if (side > 0 && c < p - tol) { broke = j; side = -1 }
      continue
    }
    if (j === broke) continue
    if (side > 0) {
      if (c < p - tol) { broke = -1; side = -1 }
      else if (l <= p + tol && c > p) {
        out.push({ id: `rbs:${sec(t)}`, kind: 'rbs', levelId: level.id, price: p, brokeAt: broke, index: j, time: t })
        broke = -1
      }
    } else {
      if (c > p + tol) { broke = -1; side = 1 }
      else if (h >= p - tol && c < p) {
        out.push({ id: `sbr:${sec(t)}`, kind: 'sbr', levelId: level.id, price: p, brokeAt: broke, index: j, time: t })
        broke = -1
      }
    }
  }
  return out
}

/** Three-candle imbalance: the middle candle moved so fast that the outer two never overlapped. */
export function findGaps(candles: Candle[], a: number[], minGap: number): Gap[] {
  const out: Gap[] = []
  for (let i = 2; i < candles.length; i++) {
    const before = candles[i - 2]
    const now = candles[i]
    let gap: Gap | null = null
    if (now.l > before.h && now.l - before.h >= minGap * a[i]) {
      gap = { id: `fvg:${sec(now.t)}`, dir: 'up', top: now.l, bottom: before.h, index: i, time: now.t }
      for (let j = i + 1; j < candles.length; j++) if (candles[j].l <= gap.bottom) { gap.filledAt = j; break }
    } else if (now.h < before.l && before.l - now.h >= minGap * a[i]) {
      gap = { id: `fvg:${sec(now.t)}`, dir: 'down', top: before.l, bottom: now.h, index: i, time: now.t }
      for (let j = i + 1; j < candles.length; j++) if (candles[j].h >= gap.top) { gap.filledAt = j; break }
    }
    if (gap) out.push(gap)
  }
  return out
}

export function detectStructure(candles: Candle[], options: Partial<StructureOptions> = {}): Structure {
  const o = { ...DEFAULT_STRUCTURE, ...options }
  const empty: Structure = { trend: 'none', atr: 0, swings: [], breaks: [], levels: [], flips: [], gaps: [] }
  if (candles.length < 2 * o.pivot + 2) return empty

  const a = atr(candles, o.atrPeriod)
  const atrNow = a.at(-1)!
  const swings = findSwings(candles, o.pivot)
  const { breaks, trend } = findBreaks(candles, swings)
  const all = clusterLevels(candles, swings, o.levelTol * atrNow)
  // flips only on levels price has respected at least twice; one swing is just a swing
  const flips = all.filter(l => l.touches >= 2).flatMap(l => findFlips(candles, l, a, o.levelTol)).sort((x, y) => x.index - y.index)
  const n = candles.length - 1
  const levels = all
    .map(l => ({ l, score: l.touches * (0.5 + (0.5 * l.lastIndex) / n) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, o.maxLevels)
    .map(x => x.l)
    .sort((x, y) => y.price - x.price)
  return { trend, atr: atrNow, swings, breaks, levels, flips, gaps: findGaps(candles, a, o.minGap) }
}
