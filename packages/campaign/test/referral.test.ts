import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyReferrals, canBind, makeCode, normalizeHandle, qualifies } from '../src/referral.ts'

test('codes avoid characters people misread', () => {
  let n = 0
  const bytes = (len: number) => Uint8Array.from({ length: len }, () => n++ % 256)
  for (let i = 0; i < 50; i++) assert.match(makeCode(bytes), /^[2-9A-HJKMNP-Z]{6}$/)
})

test('X handles normalize to vanity codes', () => {
  assert.equal(normalizeHandle('@Demo_Trader'), 'demo_trader')
  assert.equal(normalizeHandle('has space'), null)
  assert.equal(normalizeHandle('waytoolonghandle_x'), null)
})

test('binding rules', () => {
  const chain: Record<string, string> = { b: 'a', c: 'b' }
  const base = { refereeHasTraded: false, sameCluster: false, referrerOf: (x: string) => chain[x] }
  assert.deepEqual(canBind({ ...base, referee: 'a', referrer: 'a' }), { ok: false, reason: 'self_referral' })
  assert.deepEqual(canBind({ ...base, referee: 'd', referrer: 'c', refereeHasTraded: true }), { ok: false, reason: 'already_trading' })
  assert.deepEqual(canBind({ ...base, referee: 'd', referrer: 'c', sameCluster: true }), { ok: false, reason: 'linked_accounts' })
  assert.deepEqual(canBind({ ...base, referee: 'a', referrer: 'c' }), { ok: false, reason: 'referral_cycle' })
  assert.deepEqual(canBind({ ...base, referee: 'd', referrer: 'c' }), { ok: true })
})

test('qualification needs activity and a deposit', () => {
  assert.equal(qualifies({ activeDays: 3, eligibleTrades: 5, depositOk: true }), true)
  assert.equal(qualifies({ activeDays: 3, eligibleTrades: 5, depositOk: false }), false)
  assert.equal(qualifies({ activeDays: 2, eligibleTrades: 50, depositOk: true }), false)
})

test('referral bonus: rate, referee boost, cap, and nothing for non-traders', () => {
  const base = new Map([['ref', 0.2], ['x', 0.6], ['y', 0.6], ['lazy', 0], ['z', 0.4]])
  const links = [
    { referrer: 'ref', referee: 'x' },
    { referrer: 'ref', referee: 'y' },
    { referrer: 'lazy', referee: 'z' },
  ]
  const out = applyReferrals(base, links, new Set(['x', 'y', 'z']))
  // 10% of 1.2 = 0.12, capped at half of own 0.2
  assert.equal(out.get('ref'), 0.2 + 0.1)
  assert.equal(out.get('x'), 0.6 * 1.05)
  assert.equal(out.get('lazy'), 0)
  assert.equal(out.get('z'), 0.4 * 1.05)
})

test('unqualified referees earn their referrer nothing', () => {
  const out = applyReferrals(new Map([['r', 0.5], ['q', 0.5]]), [{ referrer: 'r', referee: 'q' }], new Set())
  assert.equal(out.get('r'), 0.5)
  assert.equal(out.get('q'), 0.5)
})
