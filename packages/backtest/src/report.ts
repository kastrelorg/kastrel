import { FILTERS, type Interval } from '@kastrel/market'
import type { Conditional, FilterRow } from './filters.ts'
import type { SeasonReport } from './season.ts'

export interface SetupRow {
  setup: string
  interval: Interval
  trades: number
  winRate: number
  ci: [number, number]
  avgR: number
  rCi: [number, number]
  profitFactor: number
  oosTrades: number
  oosAvgR: number
  avgReturn: number
  avgMaxDrawdown: number
  avgSharpe: number
  avgHoldH: number
}

export interface SweepRow {
  leverage: number
  stops: 'structural' | 'none'
  signals: number
  taken: number
  refused: number
  liquidations: number
  winRate: number
  avgReturn: number
  worstDrawdown: number
  busted: number
  runs: number
}

export interface Results {
  generatedAt: string
  data: { coin: string; interval: Interval; from: number; to: number; bars: number }[]
  setups: SetupRow[]
  sweep: SweepRow[]
  season: SeasonReport
  lossLines?: { maxDrawdown: number; maxDailyLoss: number; carefulRanked: number; carefulTotal: number; outForLoss: number }[]
  filters?: { rows: FilterRow[]; control: FilterRow[]; z: number }
  baseRates: { setup: string; interval: Interval; n: number; winRate: number; ci: [number, number]; avgR: number; conditional?: Conditional[] }[]
}

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`
const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a')
const day = (t: number) => new Date(t).toISOString().slice(0, 10)
// win rate alone misleads: fees move the 2R breakeven above one in three, more so on short bars
function verdict(r: SetupRow): string {
  if (r.trades < 30) return 'too few trades'
  if (r.rCi[0] > 0) return 'edge'
  if (r.rCi[1] < 0) return 'loses'
  return 'no edge shown'
}

function renderFilters(f: NonNullable<Results['filters']>, line: (s?: string) => void) {
  const r = (x: number) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(3) : 'n/a')
  const tests = f.rows.length
  line('## Indicator filters')
  line()
  line(`Nine common filters, fixed before the test with textbook settings and the same code the agent runs (\`packages/market/src/filters.ts\`). Every setup trade above is tagged with each filter's verdict on the bar that gave the signal. A filter is useful only if the trades it keeps do better than the trades it removes. In-sample (first 60% of each series) the difference must clear a 95% interval widened for the ${tests} tests run at once (z = ${f.z.toFixed(2)} instead of 1.96), because among that many tests some look good by luck. Out-of-sample (last 40%) the kept trades must still beat the removed ones. Coin-flip entries go through the same filters as a control: a filter that lifts them as much as the setups is a market filter, not a confirmation of the setup.`)
  line()
  line('| Filter | Rule |')
  line('|---|---|')
  for (const x of FILTERS) line(`| ${x.name} | ${x.rule} |`)
  line()
  line('All three setups pooled, every coin and interval. R is net of fees and funding.')
  line()
  line('| Filter | Kept / removed (in-sample) | Avg R kept / removed (in-sample) | Difference (corrected 95% interval) | Avg R kept / removed (out-of-sample) | Same filter on coin flips (in-sample difference) | Holds |')
  line('|---|---|---|---|---|---|---|')
  const pooled = f.rows.filter(x => x.group === 'all_setups')
  for (const x of pooled) {
    const c = f.control.find(y => y.filter === x.filter)!
    line(`| ${x.filter} | ${x.isKept.n} / ${x.isRemoved.n} | ${r(x.isKept.avgR)} / ${r(x.isRemoved.avgR)} | ${r(x.isDiff)} (${r(x.isCi[0])} to ${r(x.isCi[1])}) | ${r(x.oosKept.avgR)} / ${r(x.oosRemoved.avgR)} | ${r(c.isDiff)} | ${x.holds ? 'yes' : 'no'} |`)
  }
  line()
  const held = f.rows.filter(x => x.holds)
  const leans = pooled.filter(x => !x.holds && x.isDiff > 0 && x.oosKept.avgR > x.oosRemoved.avgR)
  const backwards = pooled.filter(x => x.isDiff < 0 && x.oosKept.avgR < x.oosRemoved.avgR)
  const positive = f.rows.filter(x => x.oosKept.rCi[0] > 0)
  line('What this says:')
  line()
  line(held.length
    ? `- Held: ${held.map(x => `${x.filter} (${x.group})`).join(', ')}. The base rates below carry the rate with each of these filters applied.`
    : `- No filter held, for any single setup or for all of them pooled. None of these indicators measurably improved the setups on this data, so they must not raise the agent's stated confidence.`)
  if (leans.length) {
    line(`- Pointing the right way in and out of sample, without clearing the corrected test: ${leans.map(x => {
      const c = f.control.find(y => y.filter === x.filter)!
      return `${x.filter}${c.isDiff >= x.isDiff * 0.5 ? ' (coin flips improve about as much, so this is the market, not the setup)' : ''}`
    }).join(', ')}.`)
  }
  if (backwards.length) line(`- Removing better trades than it keeps, in and out of sample: ${backwards.map(x => x.filter).join(', ')}. The textbook reading of these did not fit this data.`)
  line(positive.length
    ? `- Filtered trades with an out-of-sample average R above zero at 95%: ${positive.map(x => `${x.filter} on ${x.group}`).join(', ')}.`
    : '- No filtered set of trades has an out-of-sample average R above zero at 95%. Filtering does not turn these setups into an edge after fees.')
  line()
}

export function render(res: Results): string {
  const out: string[] = []
  const line = (s = '') => out.push(s)
  line('# Backtest')
  line()
  line(`Generated ${res.generatedAt.slice(0, 16).replace('T', ' ')} UTC by \`pnpm backtest\`. Regenerate it rather than editing it.`)
  line()
  line('Real Hyperliquid candles and funding, replayed through the same paper engine, guards and campaign code the app runs. Signals come from the bar that just closed and fill at the next open; inside a bar the price is assumed to hit the stop side first. Fees are the paper taker fee (0.05% a side); funding is Hyperliquid\'s hourly rate where history exists.')
  line()
  line('## Data')
  line()
  line('| Coin | Interval | From | To | Candles |')
  line('|---|---|---|---|---|')
  for (const d of res.data) line(`| ${d.coin} | ${d.interval} | ${day(d.from)} | ${day(d.to)} | ${d.bars} |`)
  line()

  line('## Setups')
  line()
  line('Sized to risk 1% of equity per trade at 10x, target 2R. "random" is a coin flip with the same stop and target shape at the same pace; a setup is only interesting if it beats it. Out-of-sample is the last 40% of each series. R is net of fees and funding, so a 2R target needs a bit more than a one-in-three hit rate to break even. Verdict reads the 95% interval of the average R: edge when it sits above zero, loses when it sits below zero, no edge shown when it straddles zero.')
  line()
  line('| Setup | Interval | Trades | Win rate (95% CI) | Avg R (95% CI) | Out-of-sample avg R | Profit factor | Avg return per coin | Avg max drawdown | Verdict |')
  line('|---|---|---|---|---|---|---|---|---|---|')
  const order = ['choch_retest', 'flip_retest', 'fvg_retrace', 'random']
  const rows = [...res.setups].sort((a, b) => a.interval.localeCompare(b.interval) || order.indexOf(a.setup) - order.indexOf(b.setup))
  for (const r of rows) {
    line(`| ${r.setup} | ${r.interval} | ${r.trades} | ${pct(r.winRate)} (${pct(r.ci[0])} to ${pct(r.ci[1])}) | ${num(r.avgR)} (${num(r.rCi[0])} to ${num(r.rCi[1])}) | ${num(r.oosAvgR)} (${r.oosTrades}) | ${num(r.profitFactor)} | ${pct(r.avgReturn)} | ${pct(r.avgMaxDrawdown)} | ${r.setup === 'random' ? 'baseline' : verdict(r)} |`)
  }
  line()

  if (res.filters) renderFilters(res.filters, line)

  line('## Leverage')
  line()
  line('The same 1h signals across all four coins, with 10% of equity as margin at each leverage. With structural stops, any trade whose stop sits beyond the liquidation price is refused by the engine. Without stops, the position rides to the target or to liquidation.')
  line()
  line('| Leverage | Stops | Signals | Taken | Refused (stop past liquidation) | Liquidations | Win rate | Avg return | Worst drawdown | Accounts below 10% of start |')
  line('|---|---|---|---|---|---|---|---|---|---|')
  for (const r of res.sweep) {
    line(`| ${r.leverage}x | ${r.stops} | ${r.signals} | ${r.taken} | ${r.refused} | ${r.liquidations} | ${pct(r.winRate)} | ${pct(r.avgReturn)} | ${pct(r.worstDrawdown)} | ${r.busted} of ${r.runs} |`)
  }
  line()

  const s = res.season
  const usd = (x: number) => (x >= 1e6 ? `$${(x / 1e6).toFixed(x >= 1e7 ? 0 : 1)}M` : `$${Math.round(x).toLocaleString('en-US')}`)
  line('## Season simulation')
  line()
  line(`${s.days} days of 5m candles on four markets. A crowd of synthetic traders, each type one way people farm reward programs, plays through the real venue and guards; the season is then scored with the real campaign code. Every account starts with ${usd(s.rules.startBalanceUsd)} of paper balance. Entry rules: joined, $${s.rules.entry.minDepositUsd} deposited, ${usd(s.rules.entry.minVolumeUsd)} of eligible volume, ${s.rules.entry.minEligibleTrades} eligible trades. Out of the season: a ${pct(s.rules.risk.maxDrawdown, 0)} drawdown from peak, a ${pct(s.rules.risk.maxDailyLoss, 0)} loss inside one day, or a conduct finding such as wash trading. "Without protections" scores the same crowd with no entry rules, no loss lines, no minimum hold and no sybil filter.`)
  line()
  line('| Trader type | Accounts | Qualified | Flagged as paired | Avg return | Avg max drawdown | Avg worst day | Avg eligible volume | Avg eligible trades | Pool share | Pool share without protections | Most common reason left out |')
  line('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const a of s.archetypes) {
    const top = Object.entries({ ...a.missing, ...a.out }).sort((x, y) => y[1] - x[1])[0]
    line(`| ${a.kind} | ${a.accounts} | ${a.qualified} | ${a.flagged} | ${pct(a.avgReturn)} | ${pct(a.avgMaxDrawdown)} | ${pct(a.avgWorstDay)} | ${usd(a.avgVolume)} | ${num(a.avgEligibleTrades, 1)} | ${pct(a.shareFull)} | ${pct(a.shareNaive)} | ${top ? `${top[0]} (${top[1]})` : '-'} |`)
  }
  line()
  line(`Paired trades detected: ${s.mirroredPairs}. Guard refusals: ${Object.entries(s.guardRejections).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`)
  line()
  if (res.lossLines?.length) {
    line('### Choosing the loss lines')
    line()
    line('The same season played under different disqualification lines. Prop-firm challenges commonly use 10% overall and 5% in a day; on this data that removes most careful traders, because even disciplined setup trading drifts down after fees here.')
    line()
    line('| Overall drawdown line | Daily loss line | Careful traders still ranked | Accounts out for drawdown or daily loss |')
    line('|---|---|---|---|')
    for (const l of res.lossLines) line(`| ${pct(l.maxDrawdown, 0)} | ${pct(l.maxDailyLoss, 0)} | ${l.carefulRanked} of ${l.carefulTotal} | ${l.outForLoss} |`)
    line()
  }

  line('## Base rates for the agent')
  line()
  line('Written to `docs/backtest/base-rates.json`. When the agent cites a setup, these numbers are what its stated confidence should be anchored to, not a feeling.')
  line()
  line('| Setup | Interval | Cases | Hit 2R before stop | 95% interval | Avg R | With a filter that held |')
  line('|---|---|---|---|---|---|---|')
  for (const b of res.baseRates) {
    const cond = b.conditional?.map(c => `${c.filter}: ${pct(c.winRate)} of ${c.n}, avg R ${num(c.avgR)}`).join('; ') || '-'
    line(`| ${b.setup} | ${b.interval} | ${b.n} | ${pct(b.winRate)} | ${pct(b.ci[0])} to ${pct(b.ci[1])} | ${num(b.avgR)} | ${cond} |`)
  }
  line()
  line('## Limits of this test')
  line()
  line('- Hyperliquid serves only the latest 5000 candles per interval, so 15m covers about 52 days, 1h about 208, 4h about 833. Short windows mean wide intervals.')
  line('- Funding history is fetched from the start of the 1h data; older 4h bars carry no funding.')
  line('- Fills assume no slippage beyond the paper taker fee. Real fills on big caps at these sizes would be close; on KASTR they will not, which is why KASTR fills walk the pool book.')
  line('- The rules are fixed, not tuned to this data. Tuning them here would turn the out-of-sample column into in-sample.')
  line('- KASTR has no history yet, so nothing here says how the setups behave on a new, thin token.')
  line()
  return out.join('\n')
}
