import type { RunResult, Trade } from './sim.ts'

/** 95% Wilson interval for a win rate. Honest at small samples, where k/n alone is not. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1]
  const p = k / n
  const d = 1 + (z * z) / n
  const mid = (p + (z * z) / (2 * n)) / d
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return [Math.max(0, mid - half), Math.min(1, mid + half)]
}

export function maxDrawdown(values: number[]): number {
  let peak = -Infinity
  let worst = 0
  for (const v of values) {
    peak = Math.max(peak, v)
    if (peak > 0) worst = Math.max(worst, (peak - v) / peak)
  }
  return worst
}

/** Annualized Sharpe from end-of-day equity. Crypto trades every day, hence 365. */
export function sharpe(equity: { t: number; v: number }[]): number {
  const daily = new Map<number, number>()
  for (const e of equity) daily.set(Math.floor(e.t / 86_400_000), e.v)
  const vals = [...daily.values()]
  const rets = vals.slice(1).map((v, i) => v / vals[i] - 1)
  if (rets.length < 2) return 0
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1))
  return sd > 0 ? (mean / sd) * Math.sqrt(365) : 0
}

export interface TradeStats {
  trades: number
  winRate: number
  ci: [number, number]
  avgR: number
  /** 95% interval of the mean R; fees and funding are inside R, so this is the test that counts */
  rCi: [number, number]
  profitFactor: number
  liquidations: number
  avgHoldH: number
  fees: number
  funding: number
}

export function tradeStats(trades: Trade[]): TradeStats {
  const wins = trades.filter(t => t.net > 0)
  const gain = wins.reduce((a, t) => a + t.net, 0)
  const loss = -trades.filter(t => t.net <= 0).reduce((a, t) => a + t.net, 0)
  const n = trades.length
  const avgR = n ? trades.reduce((a, t) => a + t.r, 0) / n : 0
  const se = n > 1 ? Math.sqrt(trades.reduce((a, t) => a + (t.r - avgR) ** 2, 0) / (n - 1) / n) : Infinity
  return {
    trades: n,
    winRate: n ? wins.length / n : 0,
    ci: wilson(wins.length, n),
    avgR,
    rCi: [avgR - 1.96 * se, avgR + 1.96 * se],
    profitFactor: loss > 0 ? gain / loss : gain > 0 ? Infinity : 0,
    liquidations: trades.filter(t => t.reason === 'liquidation').length,
    avgHoldH: trades.length ? trades.reduce((a, t) => a + (t.closedAt - t.openedAt), 0) / trades.length / 3_600_000 : 0,
    fees: trades.reduce((a, t) => a + t.fees, 0),
    funding: trades.reduce((a, t) => a + t.funding, 0),
  }
}

export interface RunStats extends TradeStats {
  totalReturn: number
  maxDrawdown: number
  sharpe: number
}

export function runStats(r: RunResult, startEquity = 10_000): RunStats {
  const last = r.equity.at(-1)?.v ?? startEquity
  return {
    ...tradeStats(r.trades),
    totalReturn: last / startEquity - 1,
    maxDrawdown: maxDrawdown(r.equity.map(e => e.v)),
    sharpe: sharpe(r.equity),
  }
}
