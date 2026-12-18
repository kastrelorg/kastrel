import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ammBook, group, walk } from '../src/book.ts'

const P = 0.0412
const L = 1_000_000 // about $200k of in-range liquidity at this price

test('ask depth to +1% matches the pool formula', () => {
  const book = ammBook(P, L)
  const toOnePct = book.asks.filter(l => l.price <= P * 1.01 + 1e-12).reduce((s, l) => s + l.size, 0)
  const expected = L * (1 / Math.sqrt(P) - 1 / Math.sqrt(P * 1.01))
  assert.ok(Math.abs(toOnePct - expected) / expected < 1e-9)
})

test('bigger orders pay more impact, and an empty book refuses', () => {
  const book = ammBook(P, L)
  const small = walk(book, true, 10)!
  const big = walk(book, true, 1_500)!
  assert.ok(small.avg >= P && big.avg > small.avg)
  assert.equal(walk(book, true, 1e9), null)
  const sell = walk(book, false, 500)!
  assert.ok(sell.avg < P)
})

test('grouping keeps total size', () => {
  const book = ammBook(P, L)
  const g = group(book.asks, 0.0005, 'ask')
  const sum = (ls: { size: number }[]) => ls.reduce((s, l) => s + l.size, 0)
  assert.ok(Math.abs(sum(g) - sum(book.asks)) < 1e-6)
})
