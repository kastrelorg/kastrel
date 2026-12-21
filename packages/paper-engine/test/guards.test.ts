import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkCooldown, checkNonce, checkQuote, checkRate, churnRatio, forfeits } from '../src/guards.ts'
import { KASTR_PERP } from '../src/markets.ts'
import type { Position } from '../src/types.ts'

test('the seventh open inside a minute is refused, then allowed again', () => {
  const now = 100_000
  const opens = [41_000, 50_000, 60_000, 70_000, 80_000, 90_000]
  const v = checkRate(opens, 6, now)
  assert.equal(v.ok, false)
  assert.ok(!v.ok && v.retryAfterMs === 1_000)
  assert.equal(checkRate(opens, 6, now + 1_000).ok, true)
})

test('reopening right after a close waits out the cooldown', () => {
  assert.equal(checkCooldown(10_000, 12_000).ok, false)
  assert.equal(checkCooldown(10_000, 15_000).ok, true)
})

test('stale or diverging prices freeze trading', () => {
  assert.equal(checkQuote({ spot: 1, mark: 1, ts: 0 }, 5_000).ok, false)
  assert.equal(checkQuote({ spot: 1.05, mark: 1, ts: 0 }, 1_000).ok, false)
  assert.equal(checkQuote({ spot: 1.001, mark: 1, ts: 0 }, 1_000).ok, true)
})

test('a signed request cannot be replayed or reused late', () => {
  const seen = new Map<string, number>()
  assert.equal(checkNonce(seen, 'n1', 1_000, 2_000).ok, true)
  assert.equal(checkNonce(seen, 'n1', 1_000, 3_000).ok, false)
  assert.equal(checkNonce(seen, 'n2', 0, 120_000).ok, false)
})

test('degen profit inside the hold is forfeited, losses are not', () => {
  const p = { degen: true, openedAt: 0 } as Position
  assert.equal(forfeits(p, KASTR_PERP, 30_000, 5), true)
  assert.equal(forfeits(p, KASTR_PERP, 30_000, -5), false)
  assert.equal(forfeits(p, KASTR_PERP, 61_000, 5), false)
})

test('churn ratio flags flip trading', () => {
  assert.equal(churnRatio([5_000, 10_000, 90_000, 300_000], 60_000), 0.5)
})
