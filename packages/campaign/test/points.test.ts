import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allocate, components, missing, percentileRanks, scoreSeason, type SeasonStats } from '../src/points.ts'

const stats = (account: string, over: Partial<SeasonStats> = {}): SeasonStats => ({
  account,
  joined: true,
  depositUsd: 100,
  volumeUsd: 25_000,
  seasonDays: 10,
  activeDays: 5,
  eligibleTrades: 20,
  tradesWithStop: 20,
  violations: 0,
  returnPct: 0.1,
  maxDrawdown: 0.1,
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

test('entry needs joining, $100 deposited, the volume minimum and 5 trades', () => {
  assert.deepEqual(missing(stats('ok')), [])
  assert.deepEqual(missing(stats('x', { joined: false, depositUsd: 99.99, volumeUsd: 500, eligibleTrades: 2 })), [
    'not_joined', 'deposit_below_min', 'volume_below_min', 'too_few_trades',
  ])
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
