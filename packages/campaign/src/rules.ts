/*
 * The season's rules in one place: what it takes to enter, what takes you out, and what everyone
 * starts with. Scoring (points.ts) only ranks accounts that pass both lists.
 */

export interface Eligibility {
  minDepositUsd: number
  /** notional of eligible trades, opens and closes both counted */
  minVolumeUsd: number
  minEligibleTrades: number
}

export const DEFAULT_ELIGIBILITY: Eligibility = { minDepositUsd: 100, minVolumeUsd: 10_000_000, minEligibleTrades: 5 }

export type Missing = 'not_joined' | 'deposit_below_min' | 'volume_below_min' | 'too_few_trades'

/** Disqualifying conduct, found by the sybil checks or by review. Each one is published with its reason. */
export type Conduct =
  /** one person, several accounts (shared device, funding wallet, withdrawal address or IP block) */
  | 'multi_account'
  /** opposite trades between linked accounts so one side always wins */
  | 'wash_trading'
  /** coordinated trading with other accounts to move the ranking */
  | 'collusion'
  /** using a bug, a stale or wrong price, or any fault in the platform */
  | 'exploit'
  /** scripted trading that dodges the rate limits or the minimum hold */
  | 'automation_abuse'

export interface RiskRules {
  /** peak-to-trough fall in equity, as a fraction, that ends the season for an account */
  maxDrawdown: number
  /** fall in one UTC day, against that day's opening equity, that ends the season for an account */
  maxDailyLoss: number
}

export type Breach = 'max_drawdown' | 'daily_loss' | Conduct

export interface SeasonRules {
  /** every account that joins starts here, in paper USD; there are no refills */
  startBalanceUsd: number
  entry: Eligibility
  risk: RiskRules
}

/**
 * Equal start, so rank never depends on the size of a deposit. $10M of volume is 100 times the
 * start: about 5% of it goes to taker fees, which the season simulation shows careful traders can
 * carry. Risk limits follow the prop-firm habit of a daily and an overall loss line, set wider than
 * the usual 5% and 10% because this product offers far higher leverage; the simulation behind the
 * numbers is in docs/BACKTEST.md.
 */
export const DEFAULT_RULES: SeasonRules = {
  startBalanceUsd: 100_000,
  entry: DEFAULT_ELIGIBILITY,
  risk: { maxDrawdown: 0.3, maxDailyLoss: 0.1 },
}

export interface Standing {
  joined: boolean
  depositUsd: number
  volumeUsd: number
  eligibleTrades: number
  maxDrawdown: number
  worstDailyLoss: number
  conduct?: Conduct[]
}

/** Everything an account still lacks, so the dashboard can show the whole list at once. */
export function missing(s: Standing, cfg: Eligibility = DEFAULT_ELIGIBILITY): Missing[] {
  const out: Missing[] = []
  if (!s.joined) out.push('not_joined')
  if (s.depositUsd < cfg.minDepositUsd) out.push('deposit_below_min')
  if (s.volumeUsd < cfg.minVolumeUsd) out.push('volume_below_min')
  if (s.eligibleTrades < cfg.minEligibleTrades) out.push('too_few_trades')
  return out
}

/** Why an account is out of the season. Unlike `missing`, none of these can be fixed later in the same season. */
export function breaches(s: Standing, risk: RiskRules = DEFAULT_RULES.risk): Breach[] {
  const out: Breach[] = []
  if (s.maxDrawdown >= risk.maxDrawdown) out.push('max_drawdown')
  if (s.worstDailyLoss >= risk.maxDailyLoss) out.push('daily_loss')
  for (const c of s.conduct ?? []) if (!out.includes(c)) out.push(c)
  return out
}

export const ranked = (s: Standing, rules: SeasonRules = DEFAULT_RULES): boolean =>
  missing(s, rules.entry).length === 0 && breaches(s, rules.risk).length === 0

/** Worst peak-to-trough fall of an equity series, as a fraction of the peak. */
export function drawdown(equity: number[]): number {
  let peak = -Infinity
  let worst = 0
  for (const v of equity) {
    peak = Math.max(peak, v)
    if (peak > 0) worst = Math.max(worst, (peak - v) / peak)
  }
  return worst
}

/**
 * Worst intraday fall against the day's opening equity. `points` are (time ms, equity) in time order;
 * the first point of each UTC day is its opening equity.
 */
export function worstDailyLoss(points: { t: number; v: number }[]): number {
  let day = NaN
  let open = 0
  let worst = 0
  for (const p of points) {
    const d = Math.floor(p.t / 86_400_000)
    if (d !== day) {
      day = d
      open = p.v
    }
    if (open > 0) worst = Math.max(worst, (open - p.v) / open)
  }
  return worst
}

/** What the live check carries between marks for one account. */
export interface RiskWatch {
  peak: number
  day: number
  dayOpen: number
}

/**
 * Live version of the two loss lines, run on every equity mark (balance plus open PnL). The account
 * is out the moment a line is crossed, as on a prop-firm challenge; the caller then closes its
 * positions at mark and refuses new opens. Same definitions as `drawdown` and `worstDailyLoss`.
 */
export function watchRisk(w: RiskWatch | undefined, equity: number, now: number, risk: RiskRules = DEFAULT_RULES.risk):
  { watch: RiskWatch; breach?: 'max_drawdown' | 'daily_loss' } {
  const day = Math.floor(now / 86_400_000)
  const next: RiskWatch = w
    ? { peak: Math.max(w.peak, equity), day, dayOpen: w.day === day ? w.dayOpen : equity }
    : { peak: equity, day, dayOpen: equity }
  if (next.peak > 0 && (next.peak - equity) / next.peak >= risk.maxDrawdown) return { watch: next, breach: 'max_drawdown' }
  if (next.dayOpen > 0 && (next.dayOpen - equity) / next.dayOpen >= risk.maxDailyLoss) return { watch: next, breach: 'daily_loss' }
  return { watch: next }
}

// ---- reward pools

export interface SeasonPool {
  season: number
  /** share of total KASTR supply, in basis points (100 = 1%) */
  supplyBps: number
}

/** 2% of supply for every season together. */
export const REWARD_SUPPLY_BPS = 200

/** Placeholder split until the owner sets it: 1% for each of two seasons. */
export const SEASON_POOLS: SeasonPool[] = [
  { season: 1, supplyBps: 100 },
  { season: 2, supplyBps: 100 },
]

export function validatePools(pools: SeasonPool[], total = REWARD_SUPPLY_BPS): void {
  const seen = new Set<number>()
  for (const p of pools) {
    if (!Number.isInteger(p.supplyBps) || p.supplyBps <= 0) throw new Error(`season ${p.season}: supplyBps must be a positive whole number`)
    if (seen.has(p.season)) throw new Error(`season ${p.season} is listed twice`)
    seen.add(p.season)
  }
  const sum = pools.reduce((a, p) => a + p.supplyBps, 0)
  if (sum > total) throw new Error(`pools add up to ${sum} bps, more than the ${total} bps set aside`)
}

/** The season's pool in token base units. Rounds down, so the pools can never exceed the reserve. */
export function poolFor(season: number, totalSupply: bigint, pools: SeasonPool[] = SEASON_POOLS): bigint {
  validatePools(pools)
  const p = pools.find(x => x.season === season)
  if (!p) throw new Error(`season ${season} has no pool`)
  return (totalSupply * BigInt(p.supplyBps)) / 10_000n
}
