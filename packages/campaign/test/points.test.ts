import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allocate, components, percentileRanks, scoreSeason, type SeasonStats } from '../src/points.ts'
import { breaches, DEFAULT_RULES, drawdown, missing, poolFor, validatePools, watchRisk, worstDailyLoss, type RiskWatch } from '../src/rules.ts'

const stats = (account: string, over: Partial<SeasonStats> = {}): SeasonStats => ({
  account,
  joined: true,
  depositUsd: 100,
  volumeUsd: 12_000_000,
  seasonDays: 10,
  activeDays: 5,
  eligibleTrades: 20,
  tradesWithStop: 20,
  violations: 0,
  returnPct: 0.1,
  maxDrawdown: 0.1,
  worstDailyLoss: 0.03,
  dailyEligible: [4, 4, 4, 4, 4, 0, 0, 0, 0, 0],
  ...over,
})

test('percentile ranks share ties', () => {
  assert.deepEqual(percentileRanks([3, 1, 3, 2]), [5 / 6, 0, 5 / 6, 1 / 3])
  assert.deepEqual(percentileRanks([7]), [1])
})

test('a tiny drawdown cannot blow up the risk-adjusted score', () => {
  const c = components(stats('a', { returnPct: 0.02, maxDrawdown: 0.0001 }))
  assert.equal(c.riskAdjusted, 0.02 / 0.05)
})

test('entry needs joining, $100 deposited, $10M of volume and 5 trades', () => {
  assert.deepEqual(missing(stats('ok')), [])
  assert.deepEqual(missing(stats('x', { joined: false, depositUsd: 99.99, volumeUsd: 9_999_999, eligibleTrades: 2 })), [
    'not_joined', 'deposit_below_min', 'volume_below_min', 'too_few_trades',
  ])
  assert.equal(DEFAULT_RULES.startBalanceUsd, 100_000)
})

test('the loss lines and conduct findings take an account out, and it stops counting for the field', () => {
  assert.deepEqual(breaches(stats('ok')), [])
  assert.deepEqual(breaches(stats('x', { maxDrawdown: 0.3, worstDailyLoss: 0.1, conduct: ['wash_trading', 'wash_trading'] })), ['max_drawdown', 'daily_loss', 'wash_trading'])
  const base = scoreSeason([stats('a'), stats('b', { returnPct: 0.5 })])
  const s = scoreSeason([stats('a'), stats('b', { returnPct: 0.5 }), stats('blown', { maxDrawdown: 0.45, returnPct: 3 }), stats('multi', { conduct: ['multi_account'], returnPct: 3 })])
  assert.equal(s.get('blown'), 0)
  assert.equal(s.get('multi'), 0)
  assert.equal(s.get('a'), base.get('a'))
})

test('drawdown runs peak to trough; daily loss resets at each UTC day', () => {
  assert.equal(drawdown([100, 120, 90, 130, 117]), 0.25)
  const day = 86_400_000
  const pts = [{ t: 0, v: 100 }, { t: 1, v: 95 }, { t: day, v: 80 }, { t: day + 1, v: 76 }, { t: 2 * day, v: 120 }]
  // day 1 opens at 80, its own open, so the 80 -> 76 fall is 5%, not the 24% since the start
  assert.equal(worstDailyLoss(pts), 0.05)
})

test('the live watch trips on the same lines the final scoring uses', () => {
  const day = 86_400_000
  const run = (marks: { t: number; v: number }[]) => {
    let w: RiskWatch | undefined
    for (const m of marks) {
      const r = watchRisk(w, m.v, m.t)
      if (r.breach) return { at: m.t, breach: r.breach }
      w = r.watch
    }
    return null
  }
  // up to 130k, then 91k: exactly 30% off the peak, spread over days so no single day hits 10%
  const slide = [100, 115, 130, 121, 113, 105, 98, 91].map((v, i) => ({ t: i * day, v: v * 1000 }))
  assert.deepEqual(run(slide), { at: 7 * day, breach: 'max_drawdown' })
  assert.equal(drawdown(slide.map(p => p.v)), 0.3)
  // 100k to 89.9k inside one day
  assert.deepEqual(run([{ t: 0, v: 100_000 }, { t: 1000, v: 95_000 }, { t: 2000, v: 89_900 }]), { at: 2000, breach: 'daily_loss' })
  // the same 10.1% fall across midnight is two smaller days
  assert.equal(run([{ t: day - 1, v: 100_000 }, { t: day, v: 95_000 }, { t: day + 1, v: 89_900 }]), null)
})

test('pools: 1% and 1% by default, never more than the 2% reserve', () => {
  const supply = 1_000_000_000n * 10n ** 18n
  assert.equal(poolFor(1, supply), 10_000_000n * 10n ** 18n)
  assert.equal(poolFor(1, supply) + poolFor(2, supply), supply / 50n)
  assert.throws(() => validatePools([{ season: 1, supplyBps: 150 }, { season: 2, supplyBps: 100 }]), /more than the 200 bps/)
  assert.throws(() => validatePools([{ season: 1, supplyBps: 50 }, { season: 1, supplyBps: 50 }]), /twice/)
  assert.throws(() => poolFor(3, supply), /no pool/)
})

test('ineligible accounts score zero and do not move the field', () => {
  const base = scoreSeason([stats('a'), stats('b', { returnPct: 0.5 })])
  const s = scoreSeason([
    stats('a'), stats('b', { returnPct: 0.5 }),
    stats('c', { eligibleTrades: 2, returnPct: 9 }),
    stats('d', { depositUsd: 50, returnPct: 9 }),
    stats('e', { joined: false, returnPct: 9 }),
  ])
  for (const x of ['c', 'd', 'e']) assert.equal(s.get(x), 0)
  assert.equal(s.get('a'), base.get('a'))
  assert.ok(s.get('b')! > s.get('a')!)
})

test('a reckless return is capped by its rank, not its size', () => {
  const careful = stats('careful', { activeDays: 10, dailyEligible: Array(10).fill(3), returnPct: 0.2, maxDrawdown: 0.05 })
  const reckless = stats('reckless', { activeDays: 2, returnPct: 40, maxDrawdown: 0.9, tradesWithStop: 2, violations: 10 })
  const s = scoreSeason([careful, reckless, stats('mid')])
  assert.ok(s.get('careful')! > s.get('reckless')!)
})

test('allocation spends the pool exactly', () => {
  const pool = 20_000_000n * 10n ** 18n
  const out = allocate(new Map([['a', 0.31], ['b', 0.33], ['c', 0.36], ['z', 0]]), pool)
  assert.equal([...out.values()].reduce((x, y) => x + y, 0n), pool)
  assert.equal(out.has('z'), false)
  assert.ok(out.get('c')! > out.get('a')!)
})

test('allocation with one base unit per account left over', () => {
  const out = allocate(new Map([['a', 1], ['b', 1], ['c', 1]]), 10n)
  assert.equal([...out.values()].reduce((x, y) => x + y, 0n), 10n)
  assert.deepEqual([...out.values()].sort(), [3n, 3n, 4n])
})
