import type { Candle } from '@kastrel/market'

/**
 * Price path inside one candle. An up candle is assumed to dip before it rallies and a down candle
 * to spike before it falls: the usual conservative order, since it hits stops before targets.
 */
export const barPath = (c: Candle): number[] => (c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c])

/** The path with every trigger price it crosses inserted in the order price reaches it, so stops fill at their price. */
export function withTriggers(path: number[], triggers: number[]): number[] {
  const out = [path[0]]
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const inside = [...new Set(triggers)].filter(t => t > lo && t < hi).sort((x, y) => (b > a ? x - y : y - x))
    out.push(...inside, b)
  }
  return out
}
