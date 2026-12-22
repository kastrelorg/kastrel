import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyFunding, close, move, newState, open, place, setStops, tick } from '../src/engine.ts'
import { liquidationPrice } from '../src/math.ts'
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

test('closing in parts pays the same as closing at once, and the rest keeps its liquidation price', () => {
  const req = { account: 'a', market: 'KASTR-PERP', side: 'long' as const, margin: 100, leverage: 10, by: 'user' as const }
  const later = ctx({ spot: 103, mark: 103 }, 100_000)
  const one = funded()
  const whole = closed(close(one, opened(open(one, req, ctx({}))).id, 'user', later))
  const s = funded()
  const p = opened(open(s, req, ctx({})))
  applyFunding(s, 0.0005, ctx({}))
  const liq = () => { const q = s.positions.get(p.id)!; return liquidationPrice(q.side, q.entry, q.qty, q.margin, q.leverage) }
  const before = liq()
  const a = closed(close(s, p.id, 'user', later, 0.25))
  assert.notEqual(a.position.id, p.id)
  assert.ok(Math.abs(a.position.qty - p.qty / 4) < 1e-9)
  assert.ok(Math.abs(liq() - before) < 1e-9)
  const b = closed(close(s, p.id, 'user', later))
  assert.equal(s.positions.size, 0)
  // the split account also paid 0.5 of funding
  assert.ok(Math.abs(a.payout + b.payout - (whole.payout - 0.5)) < 1e-9)
  assert.ok(Math.abs(a.position.feesPaid + b.position.feesPaid - whole.position.feesPaid) < 1e-9)
  assert.ok(Math.abs(a.position.fundingPaid + b.position.fundingPaid - 0.5) < 1e-9)
})

test('a rest below the smallest position closes with it, and a senseless share is refused', () => {
  const s = funded()
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: KASTR_PERP.minNotional, leverage: 1, by: 'user' }, ctx({})))
  for (const f of [0, -1, 1.5, NaN]) assert.deepEqual(close(s, p.id, 'user', ctx({}), f), { type: 'rejected', at: 0, reason: 'bad_fraction' })
  assert.equal(closed(close(s, p.id, 'user', ctx({}), 0.5)).position.id, p.id)
  assert.equal(s.positions.size, 0)
})

test('a trailing stop follows the best price and never gives back', () => {
  for (const side of ['long', 'short'] as const) {
    const s = funded()
    const dir = side === 'long' ? 1 : -1
    const at = (move: number) => { const x = 100 + dir * move; return ctx({ spot: x, mark: x }, 100_000) }
    const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side, margin: 100, leverage: 5, by: 'user' }, ctx({})))
    assert.equal(setStops(s, p.id, { trail: 0.02 }, at(0)), null)
    const stop = () => (s.positions.get(p.id)!.stopLoss! - 100) * dir
    assert.ok(Math.abs(stop() + 2) < 1e-9)
    tick(s, at(5))
    const best = stop()
    assert.ok(best > 2.8, `${side} ${best}`)
    assert.equal(tick(s, at(3.5)).length, 0)
    assert.equal(stop(), best)
    assert.equal(closed(tick(s, at(2))[0]).reason, 'stop_loss')
  }
})

test('stops are checked against the price now, not the entry', () => {
  const s = funded()
  const p = opened(open(s, { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 100, leverage: 10, by: 'user' }, ctx({})))
  const up = ctx({ spot: 105, mark: 105 })
  assert.equal(setStops(s, p.id, { stopLoss: 100 }, up), null)
  assert.equal(setStops(s, p.id, { stopLoss: 106 }, up), 'bad_stop_loss')
  assert.equal(setStops(s, p.id, { takeProfit: 104 }, up), 'bad_take_profit')
  assert.equal(setStops(s, p.id, { stopLoss: 80 }, up), 'stop_beyond_liquidation')
  assert.equal(setStops(s, p.id, { trail: 0.9 }, up), 'bad_trail')
  // a trail starts from the tighter of the two
  assert.equal(setStops(s, p.id, { stopLoss: 104, trail: 0.05 }, up), null)
  assert.equal(s.positions.get(p.id)!.stopLoss, 104)
  assert.equal(setStops(s, p.id, {}, up), null)
  assert.equal(s.positions.get(p.id)!.stopLoss, undefined)
  assert.equal(s.positions.get(p.id)!.trail, undefined)
})

test('an order that could never open is refused when it is placed or moved', () => {
  const s = funded()
  const o = { account: 'a', market: 'KASTR-PERP', side: 'long' as const, kind: 'limit' as const, trigger: 99, margin: 50, leverage: 20, stopLoss: 97, takeProfit: 103, placedBy: 'user' as const }
  const why = (over: Partial<typeof o>) => (place(s, { ...o, ...over }, ctx({})) as { reason: string }).reason
  assert.equal(why({ stopLoss: 99.5 }), 'bad_stop_loss')
  assert.equal(why({ takeProfit: 98 }), 'bad_take_profit')
  assert.equal(why({ stopLoss: 90 }), 'stop_beyond_liquidation')
  assert.equal(why({ margin: 0.01, leverage: 1 }), 'below_min_notional')
  const placed = place(s, o, ctx({}))
  assert.ok('id' in placed)
  assert.equal(move(s, placed.id, 'b', 98.5, KASTR_PERP), 'unknown_order')
  assert.equal(move(s, placed.id, 'a', 96, KASTR_PERP), 'bad_stop_loss')
  assert.equal(move(s, placed.id, 'a', 98.5, KASTR_PERP), null)
  assert.equal(s.orders.get(placed.id)!.trigger, 98.5)
})

test('a resting limit order opens when the mark crosses it', () => {
  const s = funded()
  place(s, { account: 'a', market: 'KASTR-PERP', side: 'long', kind: 'limit', trigger: 99, margin: 50, leverage: 20, placedBy: 'user' }, ctx({}))
  assert.equal(tick(s, ctx({ mark: 99.5, spot: 99.5 })).length, 0)
  const evs = tick(s, ctx({ mark: 98.9, spot: 98.9 }))
  assert.deepEqual(evs.map(e => e.type), ['order_triggered', 'opened'])
})
