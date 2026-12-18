import type { Candle, Structure } from '@kestrel/market'

/*
 * The setups the agent is allowed to call, written as plain rules so they can be measured. Each
 * sees only the candles up to the bar that just closed; the entry happens at the next open.
 */

export interface Signal {
  setup: string
  side: 'long' | 'short'
  stop: number
  target: number
}

export interface Strategy {
  name: string
  next(window: Candle[], s: Structure): Signal | null
}

const plan = (setup: string, side: 'long' | 'short', entry: number, stop: number, rr: number): Signal =>
  ({ setup, side, stop, target: entry + rr * (entry - stop) })

/** After a change of character, buy the first pullback that holds the level it broke. */
export function chochRetest(rr = 2, maxAge = 30): Strategy {
  const used = new Set<string>()
  return {
    name: 'choch_retest',
    next(w, s) {
      const last = w.length - 1
      const bar = w[last]
      const ch = s.breaks.findLast(b => b.kind === 'choch')
      if (!ch || used.has(ch.id) || ch.index === last || last - ch.index > maxAge) return null
      if (s.breaks.some(b => b.index > ch.index && b.dir !== ch.dir)) {
        used.add(ch.id)
        return null
      }
      const tol = 0.25 * s.atr
      if (ch.dir === 'up' && bar.l <= ch.level + tol && bar.c > ch.level) {
        used.add(ch.id)
        return plan(this.name, 'long', bar.c, Math.min(bar.l, ch.level) - 0.5 * s.atr, rr)
      }
      if (ch.dir === 'down' && bar.h >= ch.level - tol && bar.c < ch.level) {
        used.add(ch.id)
        return plan(this.name, 'short', bar.c, Math.max(bar.h, ch.level) + 0.5 * s.atr, rr)
      }
      return null
    },
  }
}

/** Enter on the bar that confirms an RBS or SBR flip. */
export function flipRetest(rr = 2): Strategy {
  const used = new Set<string>()
  return {
    name: 'flip_retest',
    next(w, s) {
      const last = w.length - 1
      const bar = w[last]
      const f = s.flips.find(x => x.index === last && !used.has(x.id))
      if (!f) return null
      used.add(f.id)
      return f.kind === 'rbs'
        ? plan(this.name, 'long', bar.c, Math.min(bar.l, f.price) - 0.5 * s.atr, rr)
        : plan(this.name, 'short', bar.c, Math.max(bar.h, f.price) + 0.5 * s.atr, rr)
    },
  }
}

/** With the trend, enter when price dips into an open fair value gap and closes back out of it. */
export function fvgRetrace(rr = 2, maxAge = 40): Strategy {
  const used = new Set<string>()
  return {
    name: 'fvg_retrace',
    next(w, s) {
      if (s.trend === 'none') return null
      const last = w.length - 1
      const bar = w[last]
      const g = s.gaps.findLast(x => x.dir === s.trend && x.filledAt === undefined && !used.has(x.id) && x.index < last - 1 && last - x.index <= maxAge)
      if (!g) return null
      if (g.dir === 'up' && bar.l <= g.top && bar.c > g.top) {
        used.add(g.id)
        return plan(this.name, 'long', bar.c, g.bottom - 0.25 * s.atr, rr)
      }
      if (g.dir === 'down' && bar.h >= g.bottom && bar.c < g.bottom) {
        used.add(g.id)
        return plan(this.name, 'short', bar.c, g.top + 0.25 * s.atr, rr)
      }
      return null
    },
  }
}

/** Seeded generator, so every run of the backtest gives the same numbers. */
export function rng(seed: number): () => number {
  let x = seed % 2147483647 || 1
  return () => (x = (x * 16807) % 2147483647) / 2147483647
}

/** Coin flips with the same stop and target shape. A setup that cannot beat this has no edge. */
export function randomEntries(rate: number, seed = 1, stopAtr = 1, rr = 2): Strategy {
  const r = rng(seed)
  return {
    name: 'random',
    next(w, s) {
      if (r() > rate || s.atr <= 0) return null
      const c = w.at(-1)!.c
      const long = r() < 0.5
      return plan(this.name, long ? 'long' : 'short', c, long ? c - stopAtr * s.atr : c + stopAtr * s.atr, rr)
    },
  }
}

export const SETUPS = [chochRetest, flipRetest, fvgRetrace]
