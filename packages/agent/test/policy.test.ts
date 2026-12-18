import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorize, DEFAULT_LIMITS, type AccountView, type Limits } from '../src/policy.ts'
import { toolByName } from '../src/tools.ts'

const t = (name: string) => toolByName.get(name)!
const view: AccountView = { positions: [{ id: 'p1', market: 'BTC-PERP', side: 'long', stopLoss: 60000 }], orders: [{ id: 'o1', market: 'ETH-PERP' }], realizedToday: 0 }
const order = { market: 'BTC-PERP', side: 'long', type: 'market', margin: 100, leverage: 10, stop_loss: 60000, confidence: 0.8, thesis: 'x' }
const at = (level: Limits['level'], over: Partial<Limits> = {}): Limits => ({ ...DEFAULT_LIMITS, level, ...over })

test('reads are always allowed, even with the kill switch on', () => {
  assert.deepEqual(authorize(t('get_candles'), {}, at(0, { killSwitch: true }), view), { kind: 'allow' })
})

test('the kill switch stops drawing and trading', () => {
  assert.deepEqual(authorize(t('draw_on_chart'), {}, at(3, { killSwitch: true }), view), { kind: 'deny', reason: 'kill_switch' })
  assert.deepEqual(authorize(t('propose_order'), order, at(3, { killSwitch: true }), view), { kind: 'deny', reason: 'kill_switch' })
})

test('level gates', () => {
  assert.deepEqual(authorize(t('draw_on_chart'), {}, at(0), view), { kind: 'deny', reason: 'needs_level_1' })
  assert.deepEqual(authorize(t('draw_on_chart'), {}, at(1), view), { kind: 'allow' })
  assert.deepEqual(authorize(t('propose_order'), order, at(1), view), { kind: 'deny', reason: 'needs_level_2' })
})

test('level 2 always asks, level 3 acts when confident and inside limits', () => {
  assert.deepEqual(authorize(t('propose_order'), order, at(2), view), { kind: 'ask', reason: 'needs_approval' })
  assert.deepEqual(authorize(t('propose_order'), order, at(3), view), { kind: 'allow' })
  assert.deepEqual(authorize(t('propose_order'), { ...order, confidence: 0.5 }, at(3), view), { kind: 'ask', reason: 'below_confidence_threshold' })
})

test('limits deny instead of asking', () => {
  assert.equal((authorize(t('propose_order'), { ...order, leverage: 500 }, at(3), view) as { reason: string }).reason, 'leverage_over_limit')
  assert.equal((authorize(t('propose_order'), { ...order, margin: 5000 }, at(3), view) as { reason: string }).reason, 'margin_over_limit')
  assert.equal((authorize(t('propose_order'), { ...order, market: 'DOGE-PERP' }, at(3), view) as { reason: string }).reason, 'market_not_allowed')
  assert.equal((authorize(t('propose_order'), order, at(3, { maxOpenPositions: 1 }), view) as { reason: string }).reason, 'too_many_positions')
  assert.equal((authorize(t('propose_order'), order, at(3), { ...view, realizedToday: -1000 }) as { reason: string }).reason, 'daily_loss_stop')
})

test('near a high-impact release even level 3 waits for a tap, and closing does not', () => {
  const near = { ...view, eventGuard: { release: 'USD CPI m/m', at: 0 } }
  assert.deepEqual(authorize(t('propose_order'), order, at(3), near), { kind: 'ask', reason: 'high_impact_event' })
  assert.deepEqual(authorize(t('propose_order'), order, at(2), near), { kind: 'ask', reason: 'high_impact_event' })
  // limits still deny first
  assert.equal((authorize(t('propose_order'), { ...order, leverage: 500 }, at(3), near) as { reason: string }).reason, 'leverage_over_limit')
  assert.deepEqual(authorize(t('close_position'), { position_id: 'p1' }, at(3), near), { kind: 'allow' })
})

test('the user can raise leverage limits up to the market cap', () => {
  assert.deepEqual(authorize(t('propose_order'), { ...order, leverage: 2000 }, at(3, { maxLeverage: 2000 }), view), { kind: 'allow' })
})

test('closing still works after the daily loss stop', () => {
  assert.deepEqual(authorize(t('close_position'), { position_id: 'p1' }, at(3), { ...view, realizedToday: -5000 }), { kind: 'allow' })
})

test('only own positions and orders', () => {
  assert.deepEqual(authorize(t('close_position'), { position_id: 'someone_else' }, at(3), view), { kind: 'deny', reason: 'not_owned' })
  assert.deepEqual(authorize(t('cancel_order'), { order_id: 'o2' }, at(3), view), { kind: 'deny', reason: 'not_owned' })
})

test('trailing a stop is delegated, loosening it never is', () => {
  assert.deepEqual(authorize(t('set_stop'), { position_id: 'p1', stop_loss: 61000 }, at(3), view), { kind: 'allow' })
  assert.deepEqual(authorize(t('set_stop'), { position_id: 'p1', stop_loss: 59000 }, at(3), view), { kind: 'ask', reason: 'loosens_stop' })
})
