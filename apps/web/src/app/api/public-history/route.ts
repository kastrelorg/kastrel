import { NextResponse } from 'next/server'
import { INFO_URL } from '@kastrel/market'
import traders from '../../../data/traders.json'
import { openPositions, roundTrips, xHandle, type Fill, type PublicHistory, type PublicPosition, type PublicTrade, type Trader } from '../../../lib/public-history.ts'

const WINDOW_DAYS = 7
const PER_TRADER = 60
const AT_ONCE = 4

export const maxDuration = 30

async function info<T>(body: object): Promise<T> {
  const r = await fetch(INFO_URL, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  })
  if (!r.ok) throw new Error(`hyperliquid info ${r.status}`)
  return (await r.json()) as T
}

async function read(t: Trader): Promise<{ trades: PublicTrade[]; open: PublicPosition[] }> {
  const startTime = Date.now() - WINDOW_DAYS * 86_400_000
  const fills = await info<Fill[]>({ type: 'userFillsByTime', user: t.address, startTime, aggregateByTime: true })
  // positions live per venue: the main one, and each builder venue ("xyz:GOOGL") this trader used
  const venues = new Set(['', ...fills.filter(f => f.coin.includes(':')).map(f => f.coin.split(':')[0])])
  const states = await Promise.all([...venues].map(dex => info<{ assetPositions: Parameters<typeof openPositions>[0] }>({ type: 'clearinghouseState', user: t.address, ...(dex ? { dex } : {}) })))
  return { trades: roundTrips(fills, t.address).slice(0, PER_TRADER), open: states.flatMap(s => openPositions(s.assetPositions, t.address)) }
}

async function rebuild(): Promise<PublicHistory> {
  const list: Trader[] = traders.map(t => ({ ...t, x: xHandle(t.name) }))
  const out: PublicHistory = { asOf: Date.now(), windowDays: WINDOW_DAYS, traders: list, trades: [], open: [], failed: [] }
  const queue = [...list]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        const got = await read(t)
        out.trades.push(...got.trades)
        out.open.push(...got.open)
      } catch (e) {
        console.error('public history', t.name, e)
        out.failed.push(t.name)
      }
    }
  }))
  out.trades.sort((a, b) => b.closedAt - a.closedAt)
  out.open.sort((a, b) => b.size - a.size)
  return out
}

// a partial answer is worth showing, but not worth keeping for long
const keepFor = (h: PublicHistory) => (h.failed.length ? 30 : 300)

// The venue's limits are per IP, so one server never rebuilds twice at once or more often than it has
// to. The CDN header below does the same for everyone in front of it.
let last: PublicHistory | null = null
let running: Promise<PublicHistory> | null = null
let failedAt = 0
/** while the venue is down, asking it again for every visitor only makes that worse */
const REST = 30_000
const unavailable = () => NextResponse.json({ error: 'history_unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } })

export async function GET() {
  if (!last || Date.now() - last.asOf > keepFor(last) * 1000) {
    if (Date.now() - failedAt < REST) return unavailable()
    running ??= rebuild().finally(() => (running = null))
    const fresh = await running
    if (fresh.failed.length === fresh.traders.length) {
      failedAt = Date.now()
      return unavailable()
    }
    last = fresh
  }
  const keep = keepFor(last)
  return NextResponse.json(last, { headers: { 'cache-control': `public, s-maxage=${keep}, stale-while-revalidate=${keep * 4}` } })
}
