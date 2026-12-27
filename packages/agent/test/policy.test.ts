import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorize, DEFAULT_LIMITS, LIMIT_RANGE, userLimits, type AccountView, type Limits } from '../src/policy.ts'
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

test('limits from outside are taken whole and in range, or not at all', () => {
  const mine = { maxLeverage: 50, maxMarginPerTrade: 2000, maxOpenPositions: 5, dailyLossStop: 300 }
  assert.deepEqual(userLimits({ ...mine, level: 3, markets: ['DOGE-PERP'] }), mine, 'nothing else comes along')
  for (const bad of [null, 'x', [], {}, { ...mine, maxLeverage: undefined }, { ...mine, maxLeverage: 2001 }, { ...mine, maxLeverage: 0 }, { ...mine, maxMarginPerTrade: 99.5 }, { ...mine, dailyLossStop: '300' }, { ...mine, dailyLossStop: NaN }, { ...mine, maxOpenPositions: Infinity }]) assert.equal(userLimits(bad), null, JSON.stringify(bad))
  assert.ok(userLimits(DEFAULT_LIMITS), 'what we suggest is itself allowed')
  assert.equal(userLimits(Object.fromEntries(Object.entries(LIMIT_RANGE).map(([k, r]) => [k, r[1]])))?.maxLeverage, 2000)
})

test('closing still works after the daily loss stop', () => {
  assert.deepEqual(authorize(t('close_position'), { position_id: 'p1' }, at(3), { ...view, realizedToday: -5000 }), { kind: 'allow' })
})

test('only own positions and orders', () => {
  assert.deepEqual(authorize(t('close_position'), { position_id: 'someone_else' }, at(3), view), { kind: 'deny', reason: 'not_owned' })
  assert.deepEqual(authorize(t('cancel_order'), { order_id: 'o2' }, at(3), view), { kind: 'deny', reason: 'not_owned' })
})

const wallet = {
  agentEnabled: true, paused: false,
  pools: [{ id: '0xpool', tokens: ['ETH', 'KASTR'] as [string, string] }],
  balances: { ETH: 10, KASTR: 5000 }, capLeft: { ETH: 2, KASTR: 0 },
}
const swap = { pool: '0xpool', sell: 'ETH', amount: 1, max_slippage_bps: 50, reason: 'x' }

test('a wallet swap inside the allowance asks below level 3 and goes through at level 3', () => {
  const v = { ...view, wallet }
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(2), v), { kind: 'ask', reason: 'needs_approval' })
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(3), v), { kind: 'allow' })
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(1), v), { kind: 'deny', reason: 'needs_level_2' })
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(3, { killSwitch: true }), v), { kind: 'deny', reason: 'kill_switch' })
})

test('a wallet swap is refused, with a reason, for everything the contract would refuse', () => {
  const reason = (input: object, w: object | undefined) =>
    (authorize(t('wallet_swap'), input as Record<string, unknown>, at(3), { ...view, wallet: w as typeof wallet }) as { reason: string }).reason
  assert.equal(reason(swap, undefined), 'no_wallet')
  assert.equal(reason(swap, { ...wallet, paused: true }), 'operators_paused')
  assert.equal(reason(swap, { ...wallet, agentEnabled: false }), 'agent_not_enabled')
  assert.equal(reason({ ...swap, pool: '0xother' }, wallet), 'pool_not_allowed')
  assert.equal(reason({ ...swap, sell: 'USDG' }, wallet), 'token_not_in_pool')
  assert.equal(reason({ ...swap, amount: 0 }, wallet), 'zero_amount')
  assert.equal(reason({ ...swap, amount: 11 }, wallet), 'over_balance')
  assert.equal(reason({ ...swap, amount: 3 }, wallet), 'over_daily_cap')
  assert.equal(reason({ ...swap, sell: 'KASTR', amount: 1 }, wallet), 'over_daily_cap', 'no allowance set means none')
})

test('where the owner signs, a swap always asks, at every level and without an allowance', () => {
  const own = { ...view, wallet: { ...wallet, ownerSigns: true, agentEnabled: false, paused: true, capLeft: {} } }
  for (const level of [2, 3] as const) assert.deepEqual(authorize(t('wallet_swap'), swap, at(level), own), { kind: 'ask', reason: 'owner_signs' })
  assert.deepEqual(authorize(t('wallet_swap'), { ...swap, amount: 11 }, at(3), own), { kind: 'deny', reason: 'over_balance' })
  assert.deepEqual(authorize(t('wallet_swap'), { ...swap, pool: '0xother' }, at(3), own), { kind: 'deny', reason: 'pool_not_allowed' })
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(1), own), { kind: 'deny', reason: 'needs_level_2' })
  assert.deepEqual(authorize(t('wallet_swap'), swap, at(3, { killSwitch: true }), own), { kind: 'deny', reason: 'kill_switch' })
})

test('trailing a stop is delegated, loosening it never is', () => {
  assert.deepEqual(authorize(t('set_stop'), { position_id: 'p1', stop_loss: 61000 }, at(3), view), { kind: 'allow' })
  assert.deepEqual(authorize(t('set_stop'), { position_id: 'p1', stop_loss: 59000 }, at(3), view), { kind: 'ask', reason: 'loosens_stop' })
})
