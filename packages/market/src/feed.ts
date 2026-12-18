import type { Candle } from './types.ts'

/*
 * One WebSocket to Hyperliquid. The worker feeds its writer from it; the web app opens its own per
 * browser. Subscribes only to what it has a handler for, reconnects with backoff and resubscribes.
 */

export const HL_WS = 'wss://api.hyperliquid.xyz/ws'

type Level = { px: string; sz: string }
export interface FeedHandlers {
  /** every coin's mid, but Hyperliquid pushes it only every few seconds: too slow to price fills */
  mids?(mids: Map<string, number>): void
  /** about once a second per coin; this is what quotes are built from */
  ctx?(coin: string, c: { mark: number; mid: number; oracle: number; funding: number; openInterest: number; prevDay: number; dayVolume: number }): void
  book?(coin: string, book: { bids: { price: number; size: number }[]; asks: { price: number; size: number }[] }, time: number): void
  trades?(coin: string, trades: { side: 'buy' | 'sell'; price: number; size: number; time: number }[]): void
  candle?(coin: string, interval: string, c: Candle): void
}

export interface WsLike {
  onopen: (() => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  send(data: string): void
  close(): void
}

export interface FeedOptions {
  url?: string
  WebSocketImpl?: new (url: string) => WsLike
  candleIntervals?: string[]
  delay?: (fn: () => void, ms: number) => unknown
}

const levels = (ls: Level[]) => ls.map(l => ({ price: +l.px, size: +l.sz }))

export function hyperliquidFeed(coins: string[], h: FeedHandlers, o: FeedOptions = {}) {
  const WS = o.WebSocketImpl ?? (globalThis.WebSocket as unknown as new (url: string) => WsLike)
  const delay = o.delay ?? ((fn, ms) => setTimeout(fn, ms))
  const subs: object[] = h.mids ? [{ type: 'allMids' }] : []
  for (const coin of coins) {
    if (h.book) subs.push({ type: 'l2Book', coin })
    if (h.trades) subs.push({ type: 'trades', coin })
    if (h.ctx) subs.push({ type: 'activeAssetCtx', coin })
    if (h.candle) for (const interval of o.candleIntervals ?? ['1m']) subs.push({ type: 'candle', coin, interval })
  }

  let ws: WsLike
  let stopped = false
  let attempt = 0
  let pinger: ReturnType<typeof setInterval> | undefined
  let lastMessageAt = 0

  function route(msg: { channel: string; data: any }) {
    const d = msg.data
    switch (msg.channel) {
      case 'allMids':
        h.mids?.(new Map(Object.entries(d.mids as Record<string, string>).map(([k, v]) => [k, +v])))
        break
      case 'activeAssetCtx':
        h.ctx?.(d.coin, { mark: +d.ctx.markPx, mid: +d.ctx.midPx, oracle: +d.ctx.oraclePx, funding: +d.ctx.funding, openInterest: +d.ctx.openInterest, prevDay: +d.ctx.prevDayPx, dayVolume: +d.ctx.dayNtlVlm })
        break
      case 'l2Book':
        h.book?.(d.coin, { bids: levels(d.levels[0]), asks: levels(d.levels[1]) }, d.time)
        break
      case 'trades':
        if (d.length) h.trades?.(d[0].coin, d.map((t: { side: string; px: string; sz: string; time: number }) => ({ side: t.side === 'B' ? 'buy' : 'sell', price: +t.px, size: +t.sz, time: t.time })))
        break
      case 'candle':
        h.candle?.(d.s, d.i, { t: d.t, o: +d.o, h: +d.h, l: +d.l, c: +d.c, v: +d.v })
        break
    }
  }

  function connect() {
    ws = new WS(o.url ?? HL_WS)
    ws.onopen = () => {
      attempt = 0
      for (const subscription of subs) ws.send(JSON.stringify({ method: 'subscribe', subscription }))
      // the server drops connections that stay silent for a minute
      pinger = setInterval(() => ws.send('{"method":"ping"}'), 50_000)
    }
    ws.onmessage = ev => {
      lastMessageAt = Date.now()
      route(JSON.parse(String(ev.data)))
    }
    ws.onclose = () => {
      clearInterval(pinger)
      if (!stopped) delay(connect, Math.min(30_000, 1000 * 2 ** attempt++))
    }
    ws.onerror = () => ws.close()
  }
  connect()

  return {
    stop() {
      stopped = true
      clearInterval(pinger)
      ws.close()
    },
    /** For the status page: a feed that has gone quiet is a feed that is down. */
    get lastMessageAt() {
      return lastMessageAt
    },
  }
}
