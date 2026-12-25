import { FACTORY_BLOCK, ROBINHOOD, USDG } from '@kastrel/chain'
import { fred, hyperliquidFeed, type EconEvent, type Get } from '@kastrel/market'
import { BIG_CAPS, MARKETS, type Book, type Quote } from '@kastrel/paper-engine'
import type { Hex } from 'viem'
import { createBus } from './bus.ts'
import { fillActuals, memoryCalendar, refreshCalendar } from './calendar.ts'
import { recheck, scanOnce, type Token } from './indexer.ts'
import { kastrWatcher } from './kastr.ts'
import { jsonRpc } from './rpc.ts'
import { every, settleFunding } from './scheduler.ts'
import { memoryStore, type WriterEvent } from './store.ts'
import { createWriter } from './writer.ts'

// Wires the worker from env. There is no Postgres store yet, and memory forgets everything on a restart,
// so it has to be asked for by name and is never used in production.

const env = process.env
if (env.WORKER_STORE !== 'memory') throw new Error('there is no Postgres store yet; set WORKER_STORE=memory to run on one that forgets everything on a restart')
if (env.NODE_ENV === 'production') throw new Error('no Postgres store yet; refusing to keep state in memory in production')

export type Topics = {
  quote: { market: string; quote: Quote }
  book: { market: string } & Book
  trades: { market: string; trades: { side: 'buy' | 'sell'; price: number; size: number; time: number }[] }
  events: WriterEvent[]
  /** releases from a week back to two weeks ahead, re-sent after every change */
  calendar: EconEvent[]
}

const bus = createBus<Topics>()
const { store } = memoryStore()
const writer = createWriter({ markets: MARKETS, store, publish: events => bus.emit('events', events) })
await writer.restore()

const die = (err: unknown) => {
  // a failed write stops the writer for good; the supervisor restarts us from the database
  console.error('writer stopped', err)
  process.exit(1)
}

const coins = Object.keys(BIG_CAPS)
const books = new Map<string, Book>()
const mids = new Map<string, number>()

// quotes come from each coin's context push (about 1/s): allMids arrives too rarely and would trip the 3 s staleness guard
const feed = hyperliquidFeed(coins, {
  ctx: (coin, c) => {
    if (!(c.mid > 0 && c.mark > 0)) return
    mids.set(coin, c.mid)
    const quote: Quote = { spot: c.mid, mark: c.mark, ts: Date.now(), book: books.get(coin) }
    bus.emit('quote', { market: `${coin}-PERP`, quote })
    writer.quote(`${coin}-PERP`, quote).catch(die)
  },
  book: (coin, b) => {
    books.set(coin, b)
    bus.emit('book', { market: `${coin}-PERP`, ...b })
  },
  trades: (coin, trades) => bus.emit('trades', { market: `${coin}-PERP`, trades }),
})

const stops: (() => void)[] = [
  feed.stop,
  every(3_600_000, async () => void (await settleFunding(writer, [...MARKETS.keys()]))),
]

/** setInterval that skips a beat instead of stacking calls when the last one is still running */
function poll(ms: number, fn: () => Promise<unknown>, label: string) {
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      await fn()
    } catch (err) {
      if (writer.stopped) die(err)
      console.error(`${label} failed`, err)
    } finally {
      busy = false
    }
  }, ms)
  stops.push(() => clearInterval(timer))
}

const calendar = memoryCalendar()
const DAY = 86_400_000
const get: Get = url => fetch(url, { headers: { 'user-agent': 'kastrel-worker' } })
const publishCalendar = async () => bus.emit('calendar', await calendar.between(Date.now() - 7 * DAY, Date.now() + 14 * DAY))
const refreshCal = async () => {
  const r = await refreshCalendar(get, calendar)
  if (r.skipped.length) console.warn('calendar rows not understood', r.skipped)
  await publishCalendar()
}
refreshCal().catch(err => console.error('calendar refresh failed', err))
// the feed asks for gentle polling; releases are scheduled days ahead, so 30 minutes is plenty
poll(30 * 60_000, refreshCal, 'calendar refresh')
if (env.FRED_API_KEY) {
  const source = fred(env.FRED_API_KEY, get)
  poll(10 * 60_000, async () => {
    if (await fillActuals(source.actual, calendar, Date.now())) await publishCalendar()
  }, 'calendar actuals')
}

if (env.ROBINHOOD_RPC_URL) {
  const rpc = jsonRpc(env.ROBINHOOD_RPC_URL)
  const chainId = parseInt(await rpc.call<string>('eth_chainId', []), 16)
  if (chainId !== ROBINHOOD.id) throw new Error(`ROBINHOOD_RPC_URL answers for chain ${chainId}`)
  let kastrMark: number | undefined

  if (env.KASTR_STATE_VIEW && env.KASTR_POOL_ID) {
    const paired = env.KASTR_PAIRED_WITH ?? 'ETH'
    const read = kastrWatcher(rpc, {
      stateView: env.KASTR_STATE_VIEW as Hex,
      poolId: env.KASTR_POOL_ID as Hex,
      decimals0: Number(env.KASTR_POOL_DECIMALS0 ?? 18),
      decimals1: Number(env.KASTR_POOL_DECIMALS1 ?? 18),
      invert: env.KASTR_POOL_INVERT === 'true',
      twapMs: 300_000,
      maxDeviation: 0.05,
    }, () => (paired === 'USDG' ? 1 : mids.get('ETH')))
    poll(1000, async () => {
      const quote = await read()
      if (!quote) return
      kastrMark = quote.mark
      bus.emit('quote', { market: 'KASTR-PERP', quote })
      await writer.quote('KASTR-PERP', quote)
    }, 'kastr pool read')
  }

  const tokens: Token[] = [{ address: USDG, symbol: 'USDG', decimals: 6 }]
  if (env.KASTR_TOKEN_ADDRESS) tokens.push({ address: env.KASTR_TOKEN_ADDRESS, symbol: 'KASTR', decimals: 18 })
  const deps = {
    rpc, store,
    async priceUsd(symbol: string) {
      if (symbol === 'USDG') return 1
      if (symbol === 'ETH') {
        const eth = mids.get('ETH')
        if (!eth) throw new Error('no ETH price yet; the deposit waits for one')
        return eth
      }
      // valued at the TWAP mark, so a deposit cannot be inflated by pumping the pool for one block
      if (kastrMark === undefined) throw new Error('no KASTR mark yet; the deposit waits for one')
      return kastrMark
    },
  }
  // ~8 blocks a second: 2000 blocks is about 4 minutes, and the safe line moves in batch-sized jumps
  const cfg = { chainId, tokens, native: { symbol: 'ETH', decimals: 18 }, finality: 'safe' as const, maxRange: 2000, since: Number(FACTORY_BLOCK) }
  // one after the other, never at once: both move the cursor
  let turn = 0
  poll(5000, async () => {
    // once a minute, about 30 minutes of blocks
    if (turn++ % 12 === 0) await recheck(deps, 15_000)
    await scanOnce(cfg, deps)
  }, 'deposit scan')
}

process.on('SIGINT', () => {
  for (const stop of stops) stop()
  process.exit(0)
})
console.log(`worker up: ${coins.join(', ')} from Hyperliquid${env.ROBINHOOD_RPC_URL ? ', Robinhood Chain connected' : ''}`)
