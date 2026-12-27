import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BIG_CAPS, close, liquidationPrice, newState, open, tierFor, type Position } from '@kastrel/paper-engine'
import { breakEven, marginForRisk, netAt, outcome, sizeFor } from '../src/lib/sizing.ts'
import { byDay, monthGrid } from '../src/lib/my-stats.ts'
import type { ClosedTrade } from '../src/lib/ledger.ts'

const m = BIG_CAPS.BTC
const at = (price: number, now = 100_000) => ({ market: m, quote: { spot: price, mark: price, ts: now }, now, id: () => 'p' })
const near = (a: number, b: number, off = 1e-6) => assert.ok(Math.abs(a - b) < off, `${a} is not ${b}`)

/** What the engine itself does to the balance between opening and closing. */
function booked(side: 'long' | 'short', leverage: number, exit: number, margin = 100) {
  const s = newState()
  s.balances.set('a', 10_000)
  const e = open(s, { account: 'a', market: m.id, side, margin, leverage, by: 'user' }, at(100, 0))
  assert.equal(e.type, 'opened')
  const p = { ...[...s.positions.values()][0] } as Position
  close(s, p.id, 'user', at(exit))
  return { p, net: s.balances.get('a')! - 10_000 }
}

test('the ticket promises what the engine then pays', () => {
  for (const side of ['long', 'short'] as const) for (const leverage of [5, 20, 150]) for (const exit of [99.8, 100.4]) {
    const { p, net } = booked(side, leverage, exit)
    near(netAt(m, p, exit), net)
    const plan = { side, entry: 100, margin: 100, leverage }
    const won = (side === 'long') === exit > 100
    const o = outcome(m, won ? { ...plan, target: exit } : { ...plan, stop: exit })
    near((won ? o.atTarget : o.atStop)!, net)
  }
})

test('break even gives back exactly what was paid', () => {
  for (const side of ['long', 'short'] as const) {
    const { p } = booked(side, 20, 100)
    near(netAt(m, p, breakEven(m, p)), 0)
  }
})

test('a stop or target on the wrong side promises nothing', () => {
  assert.deepEqual(outcome(m, { side: 'long', entry: 100, margin: 100, leverage: 10, stop: 101, target: 99 }), { atStop: null, atTarget: null, ratio: null })
  assert.deepEqual(outcome(m, { side: 'long', entry: 0, margin: 100, leverage: 10, stop: 101 }), { atStop: null, atTarget: null, ratio: null })
})

test('sizing from risk loses that much at the stop, and says when a limit came first', () => {
  const plan = { side: 'long' as const, entry: 100, leverage: 10, stop: 98 }
  const r = marginForRisk(m, plan, 50, 10_000)
  assert.ok('margin' in r && !r.limit)
  near(outcome(m, { ...plan, margin: r.margin }).atStop!, -50, 0.02)
  assert.deepEqual(marginForRisk(m, { ...plan, stop: undefined }, 50, 10_000), { problem: 'no_stop' })
  assert.deepEqual(marginForRisk(m, plan, 0.001, 10_000), { problem: 'too_small' })
  const poor = marginForRisk(m, plan, 5000, 1000)
  assert.ok('margin' in poor && poor.limit === 'balance' && poor.margin * (1 + 10 * m.takerFee) <= 1000)
  const big = marginForRisk(m, plan, 50_000, 1e6)
  assert.ok('margin' in big && big.limit === 'size' && big.margin * 10 <= 250_000)
})

test('a size from risk takes the lowest leverage that reaches it, and never one the stop does not survive', () => {
  const a = { side: 'long' as const, entry: 100, stop: 98, risk: 500, maxMargin: 5000, maxLeverage: 20 }
  // $500 over 2% is $25,000, which $5,000 reaches at 5x
  assert.deepEqual(sizeFor(m, a), { margin: 5000, leverage: 5, wanted: 25_000 })
  // the user allows less: as much as fits
  assert.deepEqual(sizeFor(m, { ...a, maxMargin: 500 }), { margin: 500, leverage: 20, wanted: 25_000 })
  assert.deepEqual(sizeFor(m, { ...a, maxMargin: 500, maxLeverage: 3 }), { margin: 500, leverage: 3, wanted: 25_000 })
  // allowing 2000x must not make the size smaller, or put liquidation before the stop
  for (const side of ['long', 'short'] as const) for (const maxMargin of [10, 50, 500, 20_000]) for (const away of [0.05, 0.3, 2, 30]) {
    const stop = side === 'long' ? 100 - away : 100 + away
    const low = sizeFor(m, { ...a, side, stop, maxMargin })
    const high = sizeFor(m, { ...a, side, stop, maxMargin, maxLeverage: 2000 })
    assert.ok(high && (!low || high.margin * high.leverage >= low.margin * low.leverage - 20), `${side} ${maxMargin} ${away}`)
    const { margin, leverage } = high
    const liq = liquidationPrice(side, 100, (margin * leverage) / 100, margin, leverage)
    assert.ok(side === 'long' ? liq < stop : liq > stop, 'the stop comes first')
    assert.ok(margin <= maxMargin && margin * leverage <= tierFor(m, leverage)!.maxNotional)
    assert.ok(-outcome(m, { side, entry: 100, margin, leverage, stop }).atStop! < 500 + 0.0011 * margin * leverage, 'the fee is all that comes on top')
  }
  assert.equal(sizeFor(m, { ...a, maxMargin: 0 }), undefined)
})

test('days add up, and a month starts on the right weekday', () => {
  const day = Date.UTC(2026, 11, 22, 23, 59)
  const t = (closedAt: number, net: number) => ({ closedAt, net }) as ClosedTrade
  assert.deepEqual([...byDay([t(day, 5), t(day - 60_000, -2), t(day + 60_000, 1)])], [['2026-12-22', { net: 3, trades: 2 }], ['2026-12-23', { net: 1, trades: 1 }]])
  const dec = monthGrid(2026, 11)
  // 1 December 2026 is a Tuesday
  assert.deepEqual(dec.slice(0, 3), [null, '2026-12-01', '2026-12-02'])
  assert.equal(dec.length % 7, 0)
  assert.equal(dec.filter(Boolean).length, 31)
  assert.equal(monthGrid(2028, 1).filter(Boolean).length, 29)
})
