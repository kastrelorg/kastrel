export interface SeasonStats {
  account: string
  joined: boolean
  /** deposits still held at the snapshot, in USD at the price when each was credited */
  depositUsd: number
  /** notional of eligible trades, opens and closes both counted */
  volumeUsd: number
  seasonDays: number
  activeDays: number
  /** trades that passed scoringEligible in the paper engine */
  eligibleTrades: number
  tradesWithStop: number
  /** oversizing, revenge re-entries, limit breaches */
  violations: number
  returnPct: number
  maxDrawdown: number
  /** eligible trades per day, one entry per season day */
  dailyEligible: number[]
}

export interface Weights {
  consistency: number
  riskAdjusted: number
  discipline: number
}

export const DEFAULT_WEIGHTS: Weights = { consistency: 0.4, riskAdjusted: 0.35, discipline: 0.25 }
export const DAILY_TRADE_CAP = 10

export interface Eligibility {
  minDepositUsd: number
  minVolumeUsd: number
  minEligibleTrades: number
}

/** The $100 deposit is decided. The volume figure is a placeholder until the season terms are final. */
export const DEFAULT_ELIGIBILITY: Eligibility = { minDepositUsd: 100, minVolumeUsd: 10_000, minEligibleTrades: 5 }

export type Missing = 'not_joined' | 'deposit_below_min' | 'volume_below_min' | 'too_few_trades'

/** Everything an account still lacks, so the dashboard can show the whole list at once. */
export function missing(s: SeasonStats, cfg: Eligibility = DEFAULT_ELIGIBILITY): Missing[] {
  const out: Missing[] = []
  if (!s.joined) out.push('not_joined')
  if (s.depositUsd < cfg.minDepositUsd) out.push('deposit_below_min')
  if (s.volumeUsd < cfg.minVolumeUsd) out.push('volume_below_min')
  if (s.eligibleTrades < cfg.minEligibleTrades) out.push('too_few_trades')
  return out
}
/** stops a 0.1% drawdown from turning a small gain into an enormous ratio */
const DRAWDOWN_FLOOR = 0.05

export function components(s: SeasonStats) {
  const days = Math.max(1, s.seasonDays)
  const volume = s.dailyEligible.reduce((sum, n) => sum + Math.min(n, DAILY_TRADE_CAP) / DAILY_TRADE_CAP, 0) / days
  const consistency = 0.7 * (s.activeDays / days) + 0.3 * volume
  const riskAdjusted = s.returnPct / Math.max(s.maxDrawdown, DRAWDOWN_FLOOR)
  const discipline = s.eligibleTrades
    ? 0.5 * (s.tradesWithStop / s.eligibleTrades) + 0.5 * (1 - Math.min(1, s.violations / s.eligibleTrades))
    : 0
  return { consistency, riskAdjusted, discipline }
}

/** Ties share their average rank. Output is in [0, 1]. */
export function percentileRanks(values: number[]): number[] {
  if (values.length === 1) return [1]
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0])
  const ranks = new Array<number>(values.length)
  for (let i = 0; i < order.length; ) {
    let j = i
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++
    const avg = (i + j) / 2 / (values.length - 1)
    for (let k = i; k <= j; k++) ranks[order[k][1]] = avg
    i = j + 1
  }
  return ranks
}

/**
 * Each component is ranked against the field before weighting, so no single metric can be farmed
 * to infinity: the best risk-adjusted return in the season is worth the same as the best streak.
 */
export function scoreSeason(stats: SeasonStats[], w: Weights = DEFAULT_WEIGHTS, cfg: Eligibility = DEFAULT_ELIGIBILITY): Map<string, number> {
  const scores = new Map<string, number>()
  const field = stats.filter(s => missing(s, cfg).length === 0)
  for (const s of stats) scores.set(s.account, 0)
  if (!field.length) return scores
  const comps = field.map(components)
  const c = percentileRanks(comps.map(x => x.consistency))
  const r = percentileRanks(comps.map(x => x.riskAdjusted))
  const d = percentileRanks(comps.map(x => x.discipline))
  field.forEach((s, i) => scores.set(s.account, w.consistency * c[i] + w.riskAdjusted * r[i] + w.discipline * d[i]))
  return scores
}

/** Split `pool` base units by score. Largest remainder keeps the total exact. */
export function allocate(scores: Map<string, number>, pool: bigint): Map<string, bigint> {
  const SCALE = 1_000_000_000n
  const entries = [...scores].filter(([, s]) => s > 0).map(([a, s]) => [a, BigInt(Math.round(s * 1e9))] as const)
  const total = entries.reduce((sum, [, s]) => sum + s, 0n)
  const out = new Map<string, bigint>()
  if (total === 0n) return out
  const rems: [string, bigint][] = []
  let given = 0n
  for (const [a, s] of entries) {
    const exact = pool * s * SCALE / total
    const share = exact / SCALE
    out.set(a, share)
    given += share
    rems.push([a, exact % SCALE])
  }
  rems.sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0))
  for (let i = 0; given < pool; i++, given++) {
    const a = rems[i % rems.length][0]
    out.set(a, out.get(a)! + 1n)
  }
  return out
}
