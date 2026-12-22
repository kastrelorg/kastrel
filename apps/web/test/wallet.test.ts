import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decimal } from '../src/lib/amount.ts'
import { MAX_COST } from '../src/lib/swap-rules.ts'
import { amountOf, buys, costOf, most, show, tooDear, type Me } from '../src/lib/wallet.ts'

const HYPE = 10n ** 18n
const USDC = 10n ** 6n
const me = (outside: bigint, inside = 0n): Me => ({
  owner: '0x0000000000000000000000000000000000000001', wallet: null,
  inside: { HYPE: inside, USDC: 7n * USDC }, outside: { HYPE: outside, USDC: 5n * USDC },
})

test('typed amounts become exact base units', () => {
  assert.deepEqual(amountOf('1,250.50', 'USDC', 9_999n * USDC), { amount: 1_250_500_000n })
  assert.deepEqual(amountOf('.1', 'HYPE', HYPE), { amount: HYPE / 10n })
  assert.deepEqual(amountOf('0.000000000000000001', 'HYPE', HYPE), { amount: 1n })
  assert.deepEqual(amountOf(' 5 ', 'USDC', 5n * USDC), { amount: 5n * USDC })
})

test('a comma is a decimal sign, unless it can only be a thousands mark', () => {
  assert.deepEqual(amountOf('0,5', 'HYPE', HYPE), { amount: HYPE / 2n })
  assert.deepEqual(amountOf('0,125', 'HYPE', HYPE), { amount: HYPE / 8n })
  assert.deepEqual(amountOf(',5', 'HYPE', HYPE), { amount: HYPE / 2n })
  // 1250 or 1.25? With real money that is not ours to decide
  for (const t of ['1,250', '1.000,50', '1,2,3', '12,34,567', '1,', ',']) assert.ok('why' in amountOf(t, 'USDC', 10n ** 15n), t)
  // the ticket shows prices as 65,000 and takes them back that way
  assert.equal(decimal('65,000'), '65000')
  assert.equal(decimal('1,5'), '1.5')
  assert.equal(decimal('-5'), null)
})

test('anything unclear is refused, never guessed', () => {
  for (const t of ['', 'abc', '-1', '1e3', '0x10', '1.2.3', '.', '0', '0.0', '1.0000001', '5.000001']) {
    assert.ok('why' in amountOf(t, 'USDC', 5n * USDC), t)
  }
})

test('a balance is never rounded up', () => {
  assert.equal(show(1_999_999n, 'USDC'), '1.99')
  assert.equal(show(HYPE - 1n, 'HYPE'), '0.99999')
  assert.equal(show(0n, 'HYPE'), '0')
})

test('what a swap costs is measured against the market, in both directions', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)
  // 2 HYPE at 65 is worth 130, and the pool pays 129.35
  near(costOf('HYPE', 2n * HYPE, 129_350_000n, 65), 0.005)
  near(costOf('USDC', 130n * USDC, 2n * HYPE, 65), 0)
  near(costOf('USDC', 130n * USDC, HYPE, 65), 0.5)
  assert.ok(costOf('HYPE', HYPE, 66n * USDC, 65) < 0, 'better than the market is not a cost')
  assert.equal(buys(buys('HYPE')), 'HYPE')
})

test('a swap that costs more than the limit is refused in words', () => {
  assert.equal(tooDear(MAX_COST), null)
  assert.match(tooDear(0.0512)!, /5\.1%.*2% is the limit/)
  // no price at all must never pass for free
  assert.ok(tooDear(costOf('HYPE', HYPE, 65n * USDC, NaN)))
})

test('a swap can use all that is inside, and nothing that is outside', () => {
  assert.equal(most(me(5n * HYPE, HYPE), 'swap', 'HYPE'), HYPE)
  assert.equal(most(me(5n * HYPE, HYPE), 'swap', 'USDC'), 7n * USDC)
})

test('all of the HYPE leaves the fee behind on a deposit, and nothing behind on a withdrawal', () => {
  assert.equal(most(me(HYPE), 'deposit', 'HYPE'), HYPE - 2n * 10n ** 15n)
  assert.equal(most(me(10n ** 15n), 'deposit', 'HYPE'), 0n)
  assert.equal(most(me(0n, HYPE), 'withdraw', 'HYPE'), HYPE)
  assert.equal(most(me(0n), 'deposit', 'USDC'), 5n * USDC)
})
