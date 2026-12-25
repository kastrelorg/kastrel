import { mkdir, writeFile } from 'node:fs/promises'
import { DEFAULT_RULES } from '@kastrel/campaign'
import { checkFilters, computeSeries, FILTERS, INTERVAL_MS, type Interval } from '@kastrel/market'
import { BIG_CAPS } from '@kastrel/paper-engine'
import { loadCandles, loadFunding } from './data.ts'
import { conditionalRates, studyFilters } from './filters.ts'
import { runStats, tradeStats, wilson } from './metrics.ts'
import { render, type Results, type SetupRow, type SweepRow } from './report.ts'
import { simulateSeason, type SimMarket } from './season.ts'
import { precompute, run, type RunResult, type Trade } from './sim.ts'
import { randomEntries, SETUPS } from './strategies.ts'

// Usage: pnpm backtest [--refresh]. Writes docs/BACKTEST.md and, in docs/backtest/, results.json,
// base-rates.json and filter-evidence.json (the last two are what the agent reads).

const refresh = process.argv.includes('--refresh')
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE'] as const
const INTERVALS: Interval[] = ['15m', '1h', '4h']
const LEVERAGES = [2, 5, 10, 20, 50, 100, 500, 2000]
const OUT = new URL('../../../docs/', import.meta.url)
const log = (msg: string) => process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${msg}\n`)

const results: Results = { generatedAt: new Date().toISOString(), data: [], setups: [], sweep: [], season: null!, baseRates: [] }
const tagged: (Trade & { coin: string; interval: Interval; oos: boolean; filters: Record<string, boolean | null> })[] = []
const perRun = new Map<string, ReturnType<typeof runStats>[]>()
const sweepRuns = new Map<string, { r: RunResult; signals: number }[]>()

for (const coin of COINS) {
  const market = BIG_CAPS[coin]
  const oneHour = await loadCandles(coin, '1h', refresh)
  const funding = await loadFunding(coin, oneHour[0].t, refresh)
  for (const interval of INTERVALS) {
    const candles = await loadCandles(coin, interval, refresh)
    results.data.push({ coin, interval, from: candles[0].t, to: candles.at(-1)!.t, bars: candles.length })
    log(`${coin} ${interval}: ${candles.length} candles, computing structure`)
    const structures = precompute(candles)
    const split = candles[Math.floor(candles.length * 0.6)].t
    // indicators over the whole series are still causal: each value only uses bars up to its own
    const series = computeSeries(candles, INTERVAL_MS[interval])
    const indexOf = new Map(candles.map((c, i) => [c.t, i]))
    const unknown = Object.fromEntries(FILTERS.map(f => [f.name, null]))
    const tag = (t: Trade) => {
      // filled at the open of the bar after the signal
      const i = indexOf.get(t.openedAt - INTERVAL_MS[interval])
      tagged.push({ ...t, coin, interval, oos: t.openedAt >= split, filters: i === undefined ? unknown : checkFilters(series, i, t.side) })
    }
    let signals = 0

    for (const make of SETUPS) {
      const strategy = make()
      const r = run({ candles, structures, interval, market, strategy, funding, sizing: { mode: 'risk', riskPct: 0.01, leverage: 10 } })
      signals += r.signals
      for (const t of r.trades) tag(t)
      const key = `${strategy.name}|${interval}`
      perRun.set(key, [...(perRun.get(key) ?? []), runStats(r)])

      if (interval === '1h') {
        for (const leverage of LEVERAGES) {
          for (const stops of ['structural', 'none'] as const) {
            const sr = run({ candles, structures, interval, market, strategy: make(), funding, sizing: { mode: 'margin', marginPct: 0.1, leverage, stops } })
            const k = `${leverage}|${stops}`
            sweepRuns.set(k, [...(sweepRuns.get(k) ?? []), { r: sr, signals: sr.signals }])
          }
        }
      }
    }

    // coin flips at the setups' combined pace, five seeds pooled so luck averages out
    const rate = signals / 3 / (candles.length - 300)
    for (let seed = 1; seed <= 5; seed++) {
      const r = run({ candles, structures, interval, market, strategy: randomEntries(rate, seed), funding, sizing: { mode: 'risk', riskPct: 0.01, leverage: 10 } })
      for (const t of r.trades) tag(t)
      const key = `random|${interval}`
      perRun.set(key, [...(perRun.get(key) ?? []), runStats(r)])
    }
  }
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const study = (results.filters = studyFilters(tagged))
const held = (setup: string) =>
  [...new Set(study.rows.filter(r => r.holds && (r.group === setup || r.group === 'all_setups')).map(r => r.filter))]
// what the agent may say about each filter, for all setups pooled, with the coin-flip control beside it
const evidence = study.rows.filter(r => r.group === 'all_setups').map(r => {
  const c = study.control.find(x => x.filter === r.filter)!
  const round = (x: number) => +x.toFixed(3)
  return {
    filter: r.filter,
    rule: FILTERS.find(f => f.name === r.filter)!.rule,
    holds: r.holds,
    heldFor: study.rows.filter(x => x.filter === r.filter && x.holds).map(x => x.group),
    inSampleDiffR: round(r.isDiff),
    outOfSampleKeptR: round(r.oosKept.avgR),
    outOfSampleRemovedR: round(r.oosRemoved.avgR),
    randomEntriesDiffR: round(c.isDiff),
  }
})
for (const key of perRun.keys()) {
  const [setup, interval] = key.split('|') as [string, Interval]
  const trades = tagged.filter(t => t.setup === setup && t.interval === interval)
  const s = tradeStats(trades)
  const oos = tradeStats(trades.filter(t => t.oos))
  const runs = perRun.get(key)!
  const row: SetupRow = {
    setup, interval, trades: s.trades, winRate: s.winRate, ci: s.ci, avgR: s.avgR, rCi: s.rCi, profitFactor: s.profitFactor,
    oosTrades: oos.trades, oosAvgR: oos.avgR,
    avgReturn: avg(runs.map(r => r.totalReturn)), avgMaxDrawdown: avg(runs.map(r => r.maxDrawdown)), avgSharpe: avg(runs.map(r => r.sharpe)),
    avgHoldH: s.avgHoldH,
  }
  results.setups.push(row)
  if (setup !== 'random') {
    const wins = trades.filter(t => t.net > 0).length
    results.baseRates.push({
      setup, interval, n: trades.length, winRate: s.winRate, ci: wilson(wins, trades.length), avgR: s.avgR,
      conditional: conditionalRates(trades, setup, interval, held(setup)),
    })
  }
}

for (const [key, runs] of sweepRuns) {
  const [lev, stops] = key.split('|')
  const trades = runs.flatMap(x => x.r.trades)
  const s = tradeStats(trades)
  const row: SweepRow = {
    leverage: +lev,
    stops: stops as SweepRow['stops'],
    signals: runs.reduce((a, x) => a + x.signals, 0),
    taken: trades.length,
    refused: runs.reduce((a, x) => a + (x.r.rejected.stop_beyond_liquidation ?? 0), 0),
    liquidations: s.liquidations,
    winRate: s.winRate,
    avgReturn: avg(runs.map(x => runStats(x.r).totalReturn)),
    worstDrawdown: Math.max(...runs.map(x => runStats(x.r).maxDrawdown)),
    busted: runs.filter(x => (x.r.equity.at(-1)?.v ?? 0) < 1000).length,
    runs: runs.length,
  }
  results.sweep.push(row)
}
results.sweep.sort((a, b) => a.leverage - b.leverage || a.stops.localeCompare(b.stops))

log('season simulation on 5m candles')
const season: SimMarket[] = []
for (const coin of COINS) {
  const candles = await loadCandles(coin, '5m', refresh)
  season.push({ market: BIG_CAPS[coin], candles, structures: precompute(candles) })
}
// align on common timestamps so every market steps through the same bars
const common = season.map(m => new Set(m.candles.map(c => c.t))).reduce((a, b) => new Set([...a].filter(t => b.has(t))))
for (const m of season) {
  const keep = m.candles.map((c, i) => (common.has(c.t) ? i : -1)).filter(i => i >= 0)
  m.candles = keep.map(i => m.candles[i])
  m.structures = keep.map(i => m.structures[i])
}
results.season = simulateSeason(season)
results.lossLines = [[0.1, 0.05], [0.2, 0.1], [0.3, 0.1], [0.5, 0.2]].map(([maxDrawdown, maxDailyLoss]) => {
  const r = simulateSeason(season, 42, 300, { ...DEFAULT_RULES, risk: { maxDrawdown, maxDailyLoss } })
  const careful = r.archetypes.find(a => a.kind === 'careful')!
  const outForLoss = r.archetypes.reduce((n, a) => n + (a.out.max_drawdown ?? 0) + (a.out.daily_loss ?? 0), 0)
  return { maxDrawdown, maxDailyLoss, carefulRanked: careful.qualified, carefulTotal: careful.accounts, outForLoss }
})
results.data.push(...season.map((m, i) => ({ coin: COINS[i], interval: '5m' as Interval, from: m.candles[0].t, to: m.candles.at(-1)!.t, bars: m.candles.length })))

await mkdir(new URL('backtest/', OUT), { recursive: true })
await writeFile(new URL('backtest/results.json', OUT), JSON.stringify(results, null, 1) + '\n')
await writeFile(new URL('backtest/base-rates.json', OUT), JSON.stringify(results.baseRates, null, 1) + '\n')
await writeFile(new URL('backtest/filter-evidence.json', OUT), JSON.stringify(evidence, null, 1) + '\n')
await writeFile(new URL('BACKTEST.md', OUT), render(results))
log(`done: ${tagged.length} trades. See docs/BACKTEST.md`)
