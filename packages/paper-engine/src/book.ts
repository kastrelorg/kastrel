import type { Book } from './types.ts'

export const DEFAULT_STEPS = [0.001, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1]

/**
 * Virtual order book from a concentrated-liquidity pool. Inside the active range a v3/v4 pool
 * behaves like x*y = L^2, so the base amount between two prices is L * |1/sqrt(a) - 1/sqrt(b)|.
 * Each slice is quoted at its outer price, which makes fills slightly worse than the pool, never better.
 */
export function ammBook(price: number, liquidity: number, steps: number[] = DEFAULT_STEPS): Book {
  const root = Math.sqrt(price)
  const book: Book = { bids: [], asks: [] }
  let prevAsk = 0
  let prevBid = 0
  for (const k of steps) {
    const up = price * (1 + k)
    const down = price * (1 - k)
    const cumAsk = liquidity * (1 / root - 1 / Math.sqrt(up))
    const cumBid = liquidity * (1 / Math.sqrt(down) - 1 / root)
    book.asks.push({ price: up, size: cumAsk - prevAsk })
    book.bids.push({ price: down, size: cumBid - prevBid })
    prevAsk = cumAsk
    prevBid = cumBid
  }
  return book
}

/** Average price for `notional` quote units walked through one side. Null when the book runs out. */
export function walk(book: Book, buying: boolean, notional: number): { avg: number; qty: number; last: number } | null {
  const levels = buying ? book.asks : book.bids
  let remaining = notional
  let qty = 0
  let last = NaN
  for (const l of levels) {
    last = l.price
    const cost = l.price * l.size
    if (cost >= remaining) {
      qty += remaining / l.price
      remaining = 0
      break
    }
    qty += l.size
    remaining -= cost
  }
  if (remaining > 1e-9 || qty === 0) return null
  return { avg: notional / qty, qty, last }
}

/** Group levels into buckets of `tick` for display, the way an exchange book collapses on zoom. */
export function group(levels: Book['asks'], tick: number, side: 'bid' | 'ask'): Book['asks'] {
  const out = new Map<number, number>()
  for (const l of levels) {
    const key = side === 'ask' ? Math.ceil(l.price / tick) * tick : Math.floor(l.price / tick) * tick
    out.set(key, (out.get(key) ?? 0) + l.size)
  }
  return [...out].map(([price, size]) => ({ price, size })).sort((a, b) => (side === 'ask' ? a.price - b.price : b.price - a.price))
}
