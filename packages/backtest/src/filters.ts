import { FILTERS } from '@kestrel/market'
import { wilson } from './metrics.ts'

/*
 * Does an indicator filter make a setup's trades better? Each trade carries every filter's verdict
 * from the bar that produced its signal. For each filter we compare the average R of trades it
 * keeps with the trades it removes:
 *
 *   in-sample (first 60%): the difference must clear a 95% interval widened for the number of
 *   filters and setups tested at once (Bonferroni), because with dozens of tests a few always look
 *   good by luck;
 *   out-of-sample (last 40%): the kept trades must still beat the removed ones.
 *
 * Only a filter that passes both "holds". Random entries go through the same filters as a control:
 * a filter that lifts coin flips as much as setups is a market filter, not a setup confirmation.
 */

export interface TaggedTrade {
  setup: string
  interval: string
  r: number
  net: number
  oos: boolean
  filters: Record<string, boolean | null>
}

export interface Side { n: number; avgR: number }

export interface FilterRow {
  group: string
  filter: string
  isKept: Side
  isRemoved: Side
  isDiff: number
  isCi: [number, number]
  oosKept: Side & { rCi: [number, number] }
  oosRemoved: Side
  holds: boolean
}

export const GROUPS = ['choch_retest', 'flip_retest', 'fvg_retrace', 'all_setups'] as const

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const variance = (xs: number[], m: number) => (xs.length > 1 ? xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) : NaN)

/** Normal quantile by bisection on an erf approximation (Abramowitz and Stegun 7.1.26, error under 2e-7). */
export function zFor(twoSidedAlpha: number): number {
  const erf = (x: number) => {
    const t = 1 / (1 + 0.3275911 * x)
    return 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x)
  }
  const tail = (z: number) => 1 - erf(z / Math.SQRT2) // P(|Z| > z)
  let lo = 0
  let hi = 10
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2
    if (tail(mid) > twoSidedAlpha) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** Difference of means with a Welch interval at `z`. */
export function welch(a: number[], b: number[], z: number): { diff: number; ci: [number, number] } {
  const ma = mean(a)
  const mb = mean(b)
  const se = Math.sqrt(variance(a, ma) / a.length + variance(b, mb) / b.length)
  const diff = ma - mb
  return { diff, ci: Number.isFinite(se) ? [diff - z * se, diff + z * se] : [-Infinity, Infinity] }
}

const MIN_OOS = 30

export function studyFilters(trades: TaggedTrade[], groups: readonly string[] = GROUPS): { rows: FilterRow[]; control: FilterRow[]; z: number } {
  const z = zFor(0.05 / (FILTERS.length * groups.length))
  const inGroup = (g: string) => trades.filter(t => (g === 'all_setups' ? t.setup !== 'random' : t.setup === g))
  const row = (group: string, ts: TaggedTrade[], filter: string): FilterRow => {
    const judged = ts.filter(t => t.filters[filter] !== null)
    const split = (oos: boolean, keep: boolean) => judged.filter(t => t.oos === oos && t.filters[filter] === keep).map(t => t.r)
    const [isK, isR, oosK, oosR] = [split(false, true), split(false, false), split(true, true), split(true, false)]
    const w = welch(isK, isR, z)
    const m = mean(oosK)
    const se = Math.sqrt(variance(oosK, m) / oosK.length)
    const oosKept = { n: oosK.length, avgR: m, rCi: [m - 1.96 * se, m + 1.96 * se] as [number, number] }
    return {
      group, filter,
      isKept: { n: isK.length, avgR: mean(isK) },
      isRemoved: { n: isR.length, avgR: mean(isR) },
      isDiff: w.diff,
      isCi: w.ci,
      oosKept,
      oosRemoved: { n: oosR.length, avgR: mean(oosR) },
      holds: w.ci[0] > 0 && oosK.length >= MIN_OOS && oosR.length >= MIN_OOS && oosKept.avgR > mean(oosR),
    }
  }
  const rows = groups.flatMap(g => FILTERS.map(f => row(g, inGroup(g), f.name)))
  const control = FILTERS.map(f => row('random', trades.filter(t => t.setup === 'random'), f.name))
  return { rows, control, z }
}

export interface Conditional { filter: string; n: number; winRate: number; ci: [number, number]; avgR: number }

/** Base rate of a setup's trades that passed one filter, for every filter that held for that setup or for all setups. */
export function conditionalRates(trades: TaggedTrade[], setup: string, interval: string, held: string[]): Conditional[] {
  return held.flatMap(filter => {
    const ts = trades.filter(t => t.setup === setup && t.interval === interval && t.filters[filter] === true)
    if (!ts.length) return []
    const wins = ts.filter(t => t.net > 0).length
    return [{ filter, n: ts.length, winRate: wins / ts.length, ci: wilson(wins, ts.length), avgR: mean(ts.map(t => t.r)) }]
  })
}
