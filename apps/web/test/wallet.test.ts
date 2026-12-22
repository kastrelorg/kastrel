import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountOf, most, show, type Me } from '../src/lib/wallet.ts'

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

test('all of the HYPE leaves the fee behind on a deposit, and nothing behind on a withdrawal', () => {
  assert.equal(most(me(HYPE), 'deposit', 'HYPE'), HYPE - 2n * 10n ** 15n)
  assert.equal(most(me(10n ** 15n), 'deposit', 'HYPE'), 0n)
  assert.equal(most(me(0n, HYPE), 'withdraw', 'HYPE'), HYPE)
  assert.equal(most(me(0n), 'deposit', 'USDC'), 5n * USDC)
})
