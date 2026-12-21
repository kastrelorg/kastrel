import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clusters, mirroredPairs, type OpenRecord } from '../src/sybil.ts'
import { mirrorProposal, visibleFeed, DELAY_MS, type FeedPosition } from '../src/kol.ts'

test('shared signals join accounts transitively', () => {
  const c = clusters(['a', 'b', 'c', 'd'], [['a', 'b'], ['b', 'c']])
  assert.equal(c.get('a'), c.get('c'))
  assert.notEqual(c.get('a'), c.get('d'))
})

test('linked accounts taking both sides are flagged', () => {
  const c = clusters(['a', 'b', 'x'], [['a', 'b']])
  const o = (account: string, side: 'long' | 'short', notional: number, openedAt: number): OpenRecord =>
    ({ account, market: 'KASTR-PERP', side, notional, openedAt })
  const pairs = mirroredPairs([
    o('a', 'long', 1000, 0),
    o('b', 'short', 960, 4000),
    o('x', 'short', 1000, 1000), // not linked
    o('b', 'short', 1000, 30_000), // too late
  ], c)
  assert.equal(pairs.length, 1)
  assert.deepEqual(pairs[0].map(p => p.account), ['a', 'b'])
})

test('KOL feed respects visibility and never hides closed trades', () => {
  const now = 1_000_000_000
  const open: FeedPosition = { id: 'o', market: 'BTC', side: 'long', leverage: 10, entry: 1, openedAt: now - 60_000 }
  const oldOpen: FeedPosition = { ...open, id: 'oo', openedAt: now - DELAY_MS - 1 }
  const lost: FeedPosition = { ...open, id: 'l', openedAt: now - 3_600_000, closedAt: now - DELAY_MS - 1, exit: 0.5, roe: -5 }
  const all = [open, oldOpen, lost]
  assert.deepEqual(visibleFeed(all, 'live', now).map(p => p.id), ['o', 'oo', 'l'])
  assert.deepEqual(visibleFeed(all, 'delayed', now).map(p => p.id), ['oo', 'l'])
  assert.deepEqual(visibleFeed(all, 'closed_only', now).map(p => p.id), ['l'])
  assert.deepEqual(visibleFeed(all, 'private', now), [])
})

test('mirror sizing follows the follower, inside their limits', () => {
  const p = mirrorProposal({ margin: 500, equity: 10_000, leverage: 500 }, { equity: 2_000 }, { maxLeverage: 50, maxMargin: 80, sizeRatio: 1 })
  assert.deepEqual(p, { margin: 80, leverage: 50 })
  assert.deepEqual(mirrorProposal({ margin: 100, equity: 10_000, leverage: 5 }, { equity: 2_000 }, { maxLeverage: 50, maxMargin: 80, sizeRatio: 0.5 }), { margin: 10, leverage: 5 })
  assert.equal(mirrorProposal({ margin: 100, equity: 0, leverage: 5 }, { equity: 2_000 }, { maxLeverage: 50, maxMargin: 80, sizeRatio: 1 }), null)
})
