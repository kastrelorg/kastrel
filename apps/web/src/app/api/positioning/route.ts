import { NextResponse } from 'next/server'
import { client, crowd, parseLeaderboard, pickTraders, type Fetch, type Holding, type LeaderRow } from '@kastrel/market'
import { BIG_ACCOUNTS, type Positioning } from '../../../lib/positioning.ts'

const LEADERBOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard'
/** Hyperliquid's own vault takes the other side of trades, so it would only mirror everyone else. */
const HLP = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303'
const AT_ONCE = 8
// the ranking moves slowly and the file is about 40 MB, so it is read once an hour
const PICK_FOR = 3_600_000

export const maxDuration = 60

const hl = client(((url, init) => fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(8000) })) as Fetch)

let picked: { at: number; list: LeaderRow[] } | null = null

async function traders(): Promise<LeaderRow[]> {
  if (picked && Date.now() - picked.at < PICK_FOR) return picked.list
  try {
    const [raw, children] = await Promise.all([
      fetch(LEADERBOARD, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }).then(r => {
        if (!r.ok) throw new Error(`leaderboard ${r.status}`)
        return r.json() as Promise<unknown>
      }),
      hl.vaultChildren(HLP),
    ])
    const list = pickTraders(parseLeaderboard(raw), BIG_ACCOUNTS, new Set([HLP, ...children]))
    if (!list.length) throw new Error('leaderboard: nobody trades')
    picked = { at: Date.now(), list }
  } catch (e) {
    // last hour's list still names the big accounts; with none at all there is nothing to read
    if (!picked) throw e
    console.error('positioning: kept the old list', e)
  }
  return picked.list
}

async function rebuild(): Promise<Positioning> {
  const list = await traders()
  const held: Holding[][] = []
  const failed: unknown[] = []
  const queue = [...list]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        held.push(await hl.positions(t.address))
      } catch (e) {
        failed.push(e)
      }
    }
  }))
  if (failed.length) console.error(`positioning: ${failed.length} of ${list.length} reads failed, first:`, failed[0])
  return { asOf: Date.now(), asked: list.length, read: held.length, minAccountValue: list.at(-1)!.accountValue, crowd: crowd(held) }
}

// a partial answer is worth showing, but not worth keeping for long
const keepFor = (p: Positioning) => (p.read < p.asked * 0.95 ? 30 : 300)

// The venue's limits are per IP, so one server never rebuilds twice at once or more often than it has to.
let last: Positioning | null = null
let running: Promise<Positioning> | null = null
let failedAt = 0
/** while the venue is down, asking it again for every visitor only makes that worse */
const REST = 30_000

export async function GET() {
  let keep = last ? keepFor(last) : 0
  if (!last || Date.now() - last.asOf > keep * 1000) {
    try {
      if (Date.now() - failedAt < REST) throw new Error('positioning: resting after a failure')
      running ??= rebuild().finally(() => (running = null))
      const fresh = await running
      // with most accounts unread, the split would describe whoever happened to answer
      if (fresh.read < fresh.asked / 2) throw new Error(`positioning: read ${fresh.read} of ${fresh.asked}`)
      last = fresh
      keep = keepFor(fresh)
    } catch (e) {
      if (Date.now() - failedAt >= REST) {
        console.error(e)
        failedAt = Date.now()
      }
      if (!last) return NextResponse.json({ error: 'positioning_unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } })
      // the older read carries its own time, so the page says how old it is; try again soon
      keep = 30
    }
  }
  return NextResponse.json(last, { headers: { 'cache-control': `public, s-maxage=${keep}, stale-while-revalidate=${keep * 4}` } })
}
