import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KASTR_PERP, MARKETS } from '../src/markets.ts'
import { newVenue, onQuote, submitClose, submitOpen, submitPlace, submitStops } from '../src/venue.ts'
import type { Ctx, EngineEvent, OpenRequest } from '../src/types.ts'

let n = 0
const ctx = (now: number, price = 1, over: Partial<Ctx['quote']> = {}): Ctx =>
  ({ market: KASTR_PERP, quote: { spot: price, mark: price, ts: now, ...over }, now, id: () => `p${++n}` })
const req: OpenRequest = { account: 'a', market: 'KASTR-PERP', side: 'long', margin: 10, leverage: 10, by: 'user' }

function funded() {
  const v = newVenue()
  v.state.balances.set('a', 10_000)
  return v
}
const opened = (e: EngineEvent) => {
  assert.equal(e.type, 'opened', JSON.stringify(e))
  return (e as Extract<EngineEvent, { type: 'opened' }>).position
}

test('the seventh open inside a minute is refused', () => {
  const v = funded()
  for (let i = 0; i < 6; i++) opened(submitOpen(v, { ...req, market: 'KASTR-PERP' }, ctx(1000 + i)))
  assert.deepEqual(submitOpen(v, req, ctx(2000)), { type: 'rejected', at: 2000, reason: 'rate_limited' })
  opened(submitOpen(v, req, ctx(61_001)))
})

test('closing works even when opens are rate limited, then starts the cooldown', () => {
  const v = funded()
  const ids = Array.from({ length: 6 }, (_, i) => opened(submitOpen(v, req, ctx(i))).id)
  assert.equal(submitClose(v, 'a', ids[0], 'user', ctx(10)).type, 'closed')
  assert.equal((submitOpen(v, req, ctx(20)) as { reason: string }).reason, 'rate_limited')
  const v2 = funded()
  const id = opened(submitOpen(v2, req, ctx(0))).id
  submitClose(v2, 'a', id, 'user', ctx(100_000))
  assert.equal((submitOpen(v2, req, ctx(102_000)) as { reason: string }).reason, 'cooldown')
  opened(submitOpen(v2, req, ctx(105_001)))
})

test('stale and halted prices refuse opens; stale refuses closes', () => {
  const v = funded()
  assert.equal((submitOpen(v, req, { ...ctx(10_000), quote: { spot: 1, mark: 1, ts: 0 } }) as { reason: string }).reason, 'stale_price')
  assert.equal((submitOpen(v, req, ctx(10_000, 1, { halted: true })) as { reason: string }).reason, 'market_halted')
  const id = opened(submitOpen(v, req, ctx(10_000))).id
  assert.equal((submitClose(v, 'a', id, 'user', { ...ctx(20_000), quote: { spot: 1, mark: 1, ts: 0 } }) as { reason: string }).reason, 'stale_price')
})

test('signed requests cannot be replayed', () => {
  const v = funded()
  opened(submitOpen(v, req, ctx(1000), { nonce: 'n1', signedAt: 1000 }))
  assert.equal((submitOpen(v, req, ctx(1500), { nonce: 'n1', signedAt: 1000 }) as { reason: string }).reason, 'replayed_request')
})

test('an account out of the season can close but not open or place', () => {
  const v = funded()
  const id = opened(submitOpen(v, req, ctx(0))).id
  v.out.add('a')
  assert.equal((submitOpen(v, req, ctx(1000)) as { reason: string }).reason, 'season_out')
  const placed = submitPlace(v, { account: 'a', market: 'KASTR-PERP', side: 'long', kind: 'limit', trigger: 0.9, margin: 10, leverage: 5, placedBy: 'user' }, ctx(1000))
  assert.equal((placed as { reason: string }).reason, 'season_out')
  assert.equal(submitClose(v, 'a', id, 'user', ctx(2000)).type, 'closed')
})

test('nobody closes a position that is not theirs', () => {
  const v = funded()
  const id = opened(submitOpen(v, req, ctx(0))).id
  assert.equal((submitClose(v, 'b', id, 'user', ctx(100_000)) as { reason: string }).reason, 'unknown_position')
  assert.equal(submitStops(v, 'b', id, { stopLoss: 0.95 }, ctx(100_000)), 'unknown_position')
  assert.equal(submitStops(v, 'a', id, { stopLoss: 0.95 }, { ...ctx(100_000), quote: { spot: 1, mark: 1, ts: 0 } }), 'stale_price')
  assert.equal(submitStops(v, 'a', id, { stopLoss: 0.95 }, ctx(100_000)), null)
})

test('a halted market freezes stops and liquidations', () => {
  const v = funded()
  opened(submitOpen(v, { ...req, leverage: 100, stopLoss: 0.996 }, ctx(0)))
  assert.deepEqual(onQuote(v, ctx(100_000, 0.5, { halted: true })), [])
  const events = onQuote(v, ctx(100_000, 0.99))
  assert.equal(events[0].type, 'closed')
})

test('resting orders count toward the daily action cap', () => {
  const v = newVenue({ ...newVenue().guards, maxActionsPerDay: 1 })
  const o = { account: 'a', market: 'KASTR-PERP', side: 'long' as const, kind: 'limit' as const, trigger: 0.9, margin: 10, leverage: 5, placedBy: 'user' as const }
  assert.ok('id' in submitPlace(v, o, ctx(0)))
  assert.equal((submitPlace(v, o, ctx(1)) as { reason: string }).reason, 'daily_action_cap')
})

const resting = { account: 'a', market: 'KASTR-PERP', side: 'long' as const, kind: 'limit' as const, trigger: 0.9, margin: 10, leverage: 5, placedBy: 'user' as const }
const types = (events: EngineEvent[]) => events.map(e => (e.type === 'rejected' ? e.reason : e.type))

test('orders that trigger together open at the same pace as opens by hand, and the rest keep resting', () => {
  const v = funded()
  for (let i = 0; i < 25; i++) submitPlace(v, resting, ctx(0))
  assert.equal(types(onQuote(v, ctx(1000, 0.89))).filter(t => t === 'opened').length, 6)
  assert.equal(v.state.orders.size, 19)
  assert.deepEqual(onQuote(v, ctx(2000, 0.89)), [], 'still the same minute')
  for (let m = 1; m <= 2; m++) onQuote(v, ctx(1000 + m * 60_001, 0.89))
  assert.equal(v.state.positions.size, 18)
  const last = types(onQuote(v, ctx(400_000, 0.89))).filter(t => t !== 'order_triggered')
  assert.deepEqual(last, ['opened', 'opened', ...Array(5).fill('too_many_positions')])
  assert.equal(v.state.orders.size, 0)
})

test('an order waits out the cooldown after a stop closed the same market, also within one tick', () => {
  const v = funded()
  opened(submitOpen(v, { ...req, stopLoss: 0.95 }, ctx(0)))
  submitPlace(v, resting, ctx(0))
  assert.deepEqual(types(onQuote(v, ctx(100_000, 0.89))), ['closed'])
  assert.deepEqual(onQuote(v, ctx(104_000, 0.89)), [])
  assert.deepEqual(types(onQuote(v, ctx(105_001, 0.89))), ['order_triggered', 'opened'])
})

test('an order of an account that is out of the season is dropped when it triggers', () => {
  const v = funded()
  submitPlace(v, resting, ctx(0))
  v.out.add('a')
  assert.deepEqual(types(onQuote(v, ctx(1000, 0.89))), ['order_triggered', 'season_out'])
})

test('every part of a position closed in slices names the position it came from', () => {
  const v = funded()
  const p = opened(submitOpen(v, { ...req, margin: 1000 }, ctx(0)))
  const parts = [0.1, 0.5, 1].map((share, i) => submitClose(v, 'a', p.id, 'user', ctx(100_000 + i), undefined, share) as Extract<EngineEvent, { type: 'closed' }>)
  assert.deepEqual(parts.map(e => e.position.partOf ?? e.position.id), [p.id, p.id, p.id])
  assert.equal(new Set(parts.map(e => e.position.id)).size, 3)
})

test('every market shares the 2000x rule set', () => {
  assert.deepEqual([...MARKETS.keys()], ['KASTR-PERP', 'BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP'])
  for (const m of MARKETS.values()) assert.equal(m.maxLeverage, 2000)
})
