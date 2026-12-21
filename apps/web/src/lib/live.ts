import { client, hyperliquidFeed, INTERVAL_MS, type Candle, type EconEvent, type Interval } from '@kastrel/market'
import type { Book, Quote } from '@kastrel/paper-engine'
import { signal, type Signal } from './signal.ts'

/*
 * Live prices straight from Hyperliquid into this browser. Until the worker is hosted there is no
 * server in between; the limits are per visitor, and each visitor opens one connection.
 */

export const COINS = ['BTC', 'ETH', 'SOL', 'HYPE'] as const
export type Coin = (typeof COINS)[number]
export const isCoin = (x: string | null | undefined): x is Coin => COINS.includes(x as Coin)

export interface MarketCtx { mark: number; mid: number; oracle: number; funding: number; openInterest: number; prevDay: number; dayVolume: number; at: number }
export interface Trade { side: 'buy' | 'sell'; price: number; size: number; time: number; key: number }

const each = <T>(make: () => Signal<T>) => Object.fromEntries(COINS.map(c => [c, make()])) as Record<Coin, Signal<T>>
export const ctxs = each<MarketCtx | null>(() => signal<MarketCtx | null>(null))
export const books = each<Book | null>(() => signal<Book | null>(null))
export const tapes = each<Trade[]>(() => signal<Trade[]>([]))
export const link = signal<'connecting' | 'live' | 'down'>('connecting')

export const rest = client()

/** Every mark, in arrival order. The paper account trades on this. */
const marks = new Set<(coin: Coin) => void>()
export function onMark(fn: (coin: Coin) => void) {
  marks.add(fn)
  return () => void marks.delete(fn)
}

export function quoteOf(coin: Coin): Quote | null {
  const c = ctxs[coin].get()
  return c && { spot: c.mid, mark: c.mark, ts: c.at, book: books[coin].get() ?? undefined }
}

// books and trades arrive many times a second; the screen gets the newest one four times a second
const FLUSH_MS = 250
let started = false

export function startLive() {
  if (started) return
  started = true
  const nextBook = new Map<Coin, Book>()
  const nextTrades = new Map<Coin, Trade[]>()
  let key = 0
  const feed = hyperliquidFeed([...COINS], {
    ctx(coin, c) {
      if (!isCoin(coin) || !(c.mid > 0 && c.mark > 0)) return
      ctxs[coin].set({ ...c, at: Date.now() })
      for (const fn of marks) fn(coin)
    },
    book: (coin, b) => void (isCoin(coin) && nextBook.set(coin, b)),
    trades(coin, list) {
      if (isCoin(coin)) nextTrades.set(coin, [...list.map(t => ({ ...t, key: key++ })).reverse(), ...(nextTrades.get(coin) ?? [])])
    },
  })
  setInterval(() => {
    for (const [coin, b] of nextBook) books[coin].set(b)
    for (const [coin, t] of nextTrades) tapes[coin].update(old => [...t, ...old].slice(0, 40))
    nextBook.clear()
    nextTrades.clear()
    const quiet = Date.now() - feed.lastMessageAt
    if (feed.lastMessageAt) link.set(quiet > 10_000 ? 'down' : 'live')
  }, FLUSH_MS)
}

export const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const satisfies readonly Interval[]
/** one-minute candles need two days, or there is no yesterday for the pivots and no whole day for VWAP */
const pageOf = (i: Interval) => (i === '1m' ? 3000 : 1000)

export interface CandleFeed { stop(): void; older(): Promise<boolean> }

/** History first, then live updates. A hole after a reconnect is refilled instead of drawn over. */
export function watchCandles(coin: Coin, interval: Interval, on: { all(c: Candle[]): void; last(c: Candle): void; error(e: unknown): void }): CandleFeed {
  const barMs = INTERVAL_MS[interval]
  const page = pageOf(interval)
  let list: Candle[] = []
  let stopped = false
  let loading = false
  let end = false

  async function load() {
    if (loading) return
    loading = true
    try {
      const from = list.length ? list.at(-1)!.t : Date.now() - page * barMs
      const got = await rest.candles(coin, interval, from)
      if (stopped) return
      const seen = new Map(list.map(c => [c.t, c]))
      for (const c of got) seen.set(c.t, c)
      list = [...seen.values()].sort((a, b) => a.t - b.t)
      on.all(list)
    } catch (e) {
      if (!stopped) on.error(e)
    } finally {
      loading = false
    }
  }

  const feed = hyperliquidFeed([coin], {
    candle(_, __, c) {
      const prev = list.at(-1)
      if (!prev || stopped) return
      if (c.t > prev.t + barMs) return void load()
      if (c.t < prev.t) return
      if (c.t === prev.t) list[list.length - 1] = c
      else list.push(c)
      on.last(c)
    },
  }, { candleIntervals: [interval] })
  void load()

  return {
    stop() {
      stopped = true
      feed.stop()
    },
    async older() {
      if (loading || end || !list.length) return false
      loading = true
      try {
        const first = list[0].t
        const got = (await rest.candles(coin, interval, first - page * barMs, first - 1)).filter(c => c.t < first)
        if (stopped) return false
        if (!got.length) end = true
        else on.all((list = [...got, ...list]))
        return got.length > 0
      } catch (e) {
        if (!stopped) on.error(e)
        return false
      } finally {
        loading = false
      }
    },
  }
}

export const calendar = signal<{ state: 'loading' | 'ready' | 'error'; events: EconEvent[] }>({ state: 'loading', events: [] })

let calendarAsked = false
export async function loadCalendar() {
  if (calendarAsked) return
  calendarAsked = true
  try {
    const r = await fetch('/api/calendar')
    if (!r.ok) throw new Error(`calendar ${r.status}`)
    calendar.set({ state: 'ready', events: ((await r.json()) as { events: EconEvent[] }).events })
  } catch (e) {
    console.error(e)
    calendarAsked = false
    calendar.set({ state: 'error', events: [] })
  }
}
