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

test('every market shares the 2000x rule set', () => {
  assert.deepEqual([...MARKETS.keys()], ['KASTR-PERP', 'BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP'])
  for (const m of MARKETS.values()) assert.equal(m.maxLeverage, 2000)
})
