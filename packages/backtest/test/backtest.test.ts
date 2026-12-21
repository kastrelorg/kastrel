import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Candle, Structure } from '@kastrel/market'
import { BIG_CAPS } from '@kastrel/paper-engine'
import { barPath, withTriggers } from '../src/path.ts'
import { run } from '../src/sim.ts'
import { maxDrawdown, wilson } from '../src/metrics.ts'
import { precompute } from '../src/sim.ts'
import { simulateSeason } from '../src/season.ts'
import { rng, type Strategy } from '../src/strategies.ts'

const H = 3_600_000
const flat = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ t: i * H, o: 100, h: 100.3, l: 99.7, c: 100, v: 1 }))
const structures = (n: number) => Array.from({ length: n }, () => ({ atr: 1 }) as Structure)
const once = (at: number, sig: ReturnType<Strategy['next']>): Strategy => ({ name: 'once', next: w => (w.at(-1)!.t === at * H ? sig : null) })

test('the path visits the stop side first and inserts triggers in crossing order', () => {
  assert.deepEqual(barPath({ t: 0, o: 10, h: 12, l: 9, c: 11, v: 0 }), [10, 9, 12, 11])
  assert.deepEqual(barPath({ t: 0, o: 10, h: 12, l: 9, c: 9.5, v: 0 }), [10, 12, 9, 9.5])
  // every crossing counts: 9.5 on the way down and again on the way back up
  assert.deepEqual(withTriggers([10, 9, 12, 11], [9.5, 11.5, 13]), [10, 9.5, 9, 9.5, 11.5, 12, 11.5, 11])
})

test('a signal fills at the next open and the target fills at its price, fees included', () => {
  const c = flat(330)
  c[315] = { t: 315 * H, o: 100, h: 103, l: 99.8, c: 102.5, v: 1 }
  const r = run({
    candles: c, structures: structures(c.length), interval: '1h', market: BIG_CAPS.BTC, window: 20,
    strategy: once(310, { setup: 'x', side: 'long', stop: 99, target: 102 }),
    sizing: { mode: 'risk', riskPct: 0.01, leverage: 10 },
  })
  assert.equal(r.trades.length, 1)
  const t = r.trades[0]
  assert.equal(t.openedAt, 311 * H)
  assert.equal(t.entry, 100)
  assert.equal(t.exit, 102)
  assert.equal(t.reason, 'take_profit')
  assert.ok(Math.abs(t.net - (200 - 5 - 5.1)) < 1e-6, String(t.net))
  assert.ok(Math.abs(t.r - 1.899) < 1e-6)
})

test('without a stop, high leverage rides to liquidation and loses the whole margin', () => {
  const c = flat(330)
  c[312] = { t: 312 * H, o: 100, h: 100.2, l: 99.4, c: 99.8, v: 1 }
  const r = run({
    candles: c, structures: structures(c.length), interval: '1h', market: BIG_CAPS.BTC, window: 20,
    strategy: once(310, { setup: 'x', side: 'long', stop: 99, target: 102 }),
    sizing: { mode: 'margin', marginPct: 0.1, leverage: 100, stops: 'none' },
  })
  const t = r.trades[0]
  assert.equal(t.reason, 'liquidation')
  assert.equal(t.margin, 500) // 10% of equity, cut to the 50,000 notional cap at 100x
  assert.ok(Math.abs(t.net - (-500 - 25)) < 1e-6)
})

test('a structural stop that sits past liquidation is refused, not silently moved', () => {
  const c = flat(330)
  const r = run({
    candles: c, structures: structures(c.length), interval: '1h', market: BIG_CAPS.BTC, window: 20,
    strategy: once(310, { setup: 'x', side: 'long', stop: 99, target: 102 }),
    sizing: { mode: 'margin', marginPct: 0.1, leverage: 500, stops: 'structural' },
  })
  assert.equal(r.trades.length, 0)
  assert.equal(r.rejected.stop_beyond_liquidation, 1)
})

test('wilson interval and drawdown', () => {
  const [lo, hi] = wilson(40, 100)
  assert.ok(Math.abs(lo - 0.3094) < 1e-3 && Math.abs(hi - 0.4980) < 1e-3)
  assert.deepEqual(wilson(0, 0), [0, 1])
  assert.equal(maxDrawdown([100, 120, 90, 130, 117]), 0.25)
})

test('season invariants: farmers and outsiders never get paid, the pool adds up', () => {
  const r = rng(3)
  const walk = (seed: number): Candle[] => {
    let p = 100 * seed
    return Array.from({ length: 900 }, (_, i) => {
      const o = p
      p *= 1 + (r() - 0.5) * 0.004
      return { t: i * 300_000, o, h: Math.max(o, p) * 1.0008, l: Math.min(o, p) * 0.9992, c: p, v: 1 }
    })
  }
  const markets = [BIG_CAPS.BTC, BIG_CAPS.ETH].map((market, i) => {
    const candles = walk(i + 1)
    return { market, candles, structures: precompute(candles, 120) }
  })
  const rep = simulateSeason(markets, 9, 120)
  const by = Object.fromEntries(rep.archetypes.map(a => [a.kind, a]))
  for (const k of ['churner', 'not_joined', 'underfunded'] as const) {
    assert.equal(by[k].qualified, 0, k)
    assert.equal(by[k].shareFull, 0, k)
  }
  assert.equal(by.wash.shareFull, 0)
  const total = rep.archetypes.reduce((a, x) => a + x.shareFull, 0)
  assert.ok(total === 0 || Math.abs(total - 1) < 1e-9)
  assert.ok((rep.guardRejections.cooldown ?? 0) + (rep.guardRejections.rate_limited ?? 0) > 0)
})
