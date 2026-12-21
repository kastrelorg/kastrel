import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyFunding, close, newState, open, place, tick } from '../src/engine.ts'
import { KASTR_PERP } from '../src/markets.ts'
import type { Ctx, EngineEvent, Quote } from '../src/types.ts'

let seq = 0
const ctx = (quote: Partial<Quote>, now = 0): Ctx => ({
  market: KASTR_PERP,
  quote: { spot: 100, mark: 100, ts: now, ...quote },
  now,
  id: () => `id${++seq}`,
})
const funded = (amount = 1_000) => {
  const s = newState()
  s.balances.set('a', amount)
  return s
}
const opened = (e: EngineEvent) => {
  assert.equal(e.type, 'opened', JSON.stringify(e))
  return (e as Extract<EngineEvent, { type: 'opened' }>).position
}
const closed = (e: EngineEvent) => {
  assert.equal(e.type, 'closed', JSON.stringify(e))
  return e as Extract<EngineEvent, { type: 'closed' }>
}

test('opening takes margin plus fee and fills at the worse price', () => {
  const s = funded()
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 100, leverage: 10, by: 'user' }, ctx({ spot: 100, mark: 101 })))
  assert.equal(p.entry, 101)
  assert.equal(s.balances.get('a'), 1_000 - 100 - 1_000 * 0.0005)
})

test('notional caps tighten with leverage', () => {
  const s = funded()
  const e = open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 10, leverage: 2000, by: 'user' }, ctx({}))
  assert.deepEqual([e.type, e.type === 'rejected' && e.reason], ['rejected', 'above_tier_notional'])
})

test('degen profit closed inside the hold pays nothing extra', () => {
  const s = funded()
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 2, leverage: 1000, by: 'user' }, ctx({}, 0)))
  const c = closed(close(s, p.id, 'user', ctx({ spot: 100.05, mark: 100.05 }, 20_000)))
  assert.equal(c.forfeited, true)
  assert.equal(c.payout, 2)
})

test('degen profit after the hold keeps 90%', () => {
  const s = funded()
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 2, leverage: 1000, by: 'user' }, ctx({}, 0)))
  const c = closed(close(s, p.id, 'user', ctx({ spot: 100.05, mark: 100.05 }, 61_000)))
  const gross = 0.05 * p.qty
  assert.ok(Math.abs(c.payout - (2 + gross * 0.9)) < 1e-9)
})

test('2000x is liquidated by a 0.03% move and loses exactly its margin', () => {
  const s = funded(10)
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 2.5, leverage: 2000, by: 'user' }, ctx({})))
  const before = s.balances.get('a')
  const evs = tick(s, ctx({ spot: 99.97, mark: 99.97 }, 5_000))
  assert.equal(closed(evs[0]).reason, 'liquidation')
  assert.equal(s.balances.get('a'), before)
  assert.equal(s.positions.size, 0)
  assert.ok(p.margin === 2.5)
})

test('a stop fires before the target and tracks excursions', () => {
  const s = funded()
  opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'short', margin: 100, leverage: 5, stopLoss: 102, takeProfit: 95, by: 'agent' }, ctx({})))
  assert.equal(tick(s, ctx({ mark: 98 }, 1)).length, 0)
  const c = closed(tick(s, ctx({ spot: 102.5, mark: 102.5 }, 2))[0])
  assert.equal(c.reason, 'stop_loss')
  assert.ok(c.position.mfe > 0.019 && c.position.mae < -0.024)
})

test('a stop past the liquidation price is refused', () => {
  const s = funded()
  const e = open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 10, leverage: 50, stopLoss: 90, by: 'user' }, ctx({}))
  assert.ok(e.type === 'rejected' && e.reason === 'stop_beyond_liquidation')
})

test('funding moves margin from longs to shorts', () => {
  const s = funded()
  const l = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 100, leverage: 10, by: 'user' }, ctx({})))
  s.balances.set('b', 1_000)
  const sh = opened(open(s, { account: 'b', market: 'KASTR-PERP', side: 'short', margin: 100, leverage: 10, by: 'user' }, ctx({})))
  applyFunding(s, 0.0005, ctx({}))
  assert.ok(Math.abs(s.positions.get(l.id)!.margin - 99.5) < 1e-9)
  assert.ok(Math.abs(s.positions.get(sh.id)!.margin - 100.5) < 1e-9)
})

test('a resting limit order opens when the mark crosses it', () => {
  const s = funded()
  place(s, { account: 'a', market: 'KASTR-PERP', side: 'long', kind: 'limit', trigger: 99, margin: 50, leverage: 20, placedBy: 'user' }, ctx({}))
  assert.equal(tick(s, ctx({ mark: 99.5, spot: 99.5 })).length, 0)
  const evs = tick(s, ctx({ mark: 98.9, spot: 98.9 }))
  assert.deepEqual(evs.map(e => e.type), ['order_triggered', 'opened'])
})
