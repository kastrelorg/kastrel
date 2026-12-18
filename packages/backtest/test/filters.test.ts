import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FILTERS } from '@kestrel/market'
import { conditionalRates, studyFilters, welch, zFor, type TaggedTrade } from '../src/filters.ts'
import { rng } from '../src/strategies.ts'

test('z for one test is 1.96; correcting for many widens it', () => {
  assert.ok(Math.abs(zFor(0.05) - 1.96) < 0.001)
  assert.ok(Math.abs(zFor(0.05 / 36) - 3.2) < 0.01)
  const w = welch([1, 2, 3], [0, 1, 2], 1.96)
  assert.equal(w.diff, 1)
  assert.ok(w.ci[0] < 0 && w.ci[1] > 2)
})

const trades = (lift: number, seed: number): TaggedTrade[] => {
  const r = rng(seed)
  return Array.from({ length: 2000 }, (_, i) => {
    const pass = r() < 0.5
    const R = (r() < 0.35 ? 2 : -1) + (pass ? lift : 0)
    const filters = Object.fromEntries(FILTERS.map(f => [f.name, f.name === 'killzone' ? pass : r() < 0.5]))
    return { setup: 'choch_retest', interval: '1h', r: R, net: R, oos: i >= 1200, filters }
  })
}

test('a real lift holds; noise does not', () => {
  const real = studyFilters(trades(0.6, 7), ['choch_retest'])
  const kz = real.rows.find(x => x.filter === 'killzone')!
  assert.equal(kz.holds, true, JSON.stringify(kz))
  assert.equal(real.rows.filter(x => x.holds).length, 1)
  const none = studyFilters(trades(0, 7), ['choch_retest'])
  assert.equal(none.rows.filter(x => x.holds).length, 0)
})

test('conditional base rates only use trades that passed the filter', () => {
  const ts = trades(0.6, 3)
  const [c] = conditionalRates(ts, 'choch_retest', '1h', ['killzone'])
  assert.equal(c.n, ts.filter(t => t.filters.killzone).length)
  assert.deepEqual(conditionalRates(ts, 'choch_retest', '1h', []), [])
})
