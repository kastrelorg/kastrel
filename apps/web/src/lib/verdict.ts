import type { VERDICTS } from '@kastrel/agent/tools'
import { anyPrice, coinOf, num, price } from './format.ts'
import { isCoin } from './live.ts'

/*
 * The card about somebody else's analysis. The verdict and the reasons are Claude's; everything that can
 * be worked out from the numbers is worked out here, so the card cannot contradict itself.
 */

export interface Rating {
  market: string
  interval?: string
  side: 'long' | 'short' | 'none'
  entry?: number
  stop?: number
  target?: number
  verdict: (typeof VERDICTS)[number]
  reason: string
  points: { supports: boolean; text: string }[]
}

export interface Rated extends Rating {
  /** when the card was made; missing when no price could be had */
  price?: number
  /** an order was built from it */
  built?: boolean
}

export const canTrade = (r: Rating) => r.side !== 'none' && isCoin(coinOf(r.market))
export const priceIn = (market: string, x: number) => (isCoin(coinOf(market)) ? price(market, x) : anyPrice(x))

/** Whether price has already gone past the stop or the target the idea names. */
export function passed(r: Rated): 'stop' | 'target' | null {
  if (r.side === 'none' || r.price === undefined) return null
  const past = (x: number | undefined, up: boolean) => x !== undefined && (up ? r.price! >= x : r.price! <= x)
  if (past(r.stop, r.side === 'short')) return 'stop'
  return past(r.target, r.side === 'long') ? 'target' : null
}

/** What the idea wins for each dollar it risks, from its own entry. Null when its levels are missing or do not fit its side. */
export function reward(r: Rating): number | null {
  if (r.side === 'none' || r.entry === undefined || r.stop === undefined || r.target === undefined) return null
  const way = r.side === 'long' ? 1 : -1
  const risk = (r.entry - r.stop) * way
  const gain = (r.target - r.entry) * way
  return risk > 0 && gain > 0 ? gain / risk : null
}

export function factsOf(r: Rated): [name: string, value: string][] {
  const p = (x: number) => priceIn(r.market, x)
  const ratio = reward(r)
  const rows: [string, string | undefined][] = [
    ['Its entry', r.entry && p(r.entry)], ['Its stop', r.stop && p(r.stop)], ['Its target', r.target && p(r.target)],
    ['Reward to risk', ratio === null ? undefined : `${num(ratio, 1)} to 1`],
    ['Price when checked', r.price === undefined ? 'unknown' : p(r.price)],
  ].map(([n, v]) => [n as string, v ? String(v) : undefined])
  return rows.filter((x): x is [string, string] => x[1] !== undefined)
}
