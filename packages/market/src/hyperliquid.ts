import { INTERVAL_MS, type Candle, type Interval } from './types.ts'

/*
 * Hyperliquid's public info API. No key. Limits are per IP (1200 weight a minute), so the worker
 * keeps one client and fans data out. The web preview has no worker yet and calls it per browser.
 */

export const INFO_URL = 'https://api.hyperliquid.xyz/info'
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export function client(fetchImpl: Fetch = fetch as unknown as Fetch, url = INFO_URL) {
  async function info<T>(body: object): Promise<T> {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`hyperliquid info ${r.status}`)
    return (await r.json()) as T
  }

  /** Pages forward from `start`. The API serves at most 5000 candles a call and only the most recent 5000 per interval. */
  async function candles(coin: string, interval: Interval, start: number, end = Date.now()): Promise<Candle[]> {
    const out = new Map<number, Candle>()
    let cursor = start
    for (let page = 0; page < 100 && cursor < end; page++) {
      const raw = await info<{ t: number; o: string; h: string; l: string; c: string; v: string }[]>({
        type: 'candleSnapshot',
        req: { coin, interval, startTime: cursor, endTime: end },
      })
      if (!raw.length) break
      for (const k of raw) out.set(k.t, { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v })
      const last = raw.at(-1)!.t
      if (raw.length < 5000 || last <= cursor) break
      cursor = last + INTERVAL_MS[interval]
    }
    return [...out.values()].sort((a, b) => a.t - b.t)
  }

  /** Hourly funding rates, oldest first. */
  async function funding(coin: string, start: number, end = Date.now()): Promise<{ time: number; rate: number }[]> {
    const out = new Map<number, number>()
    let cursor = start
    for (let page = 0; page < 200 && cursor < end; page++) {
      const raw = await info<{ time: number; fundingRate: string }[]>({ type: 'fundingHistory', coin, startTime: cursor, endTime: end })
      if (!raw.length) break
      for (const f of raw) out.set(f.time, +f.fundingRate)
      const last = raw.at(-1)!.time
      if (last <= cursor) break
      cursor = last + 1
    }
    return [...out].map(([time, rate]) => ({ time, rate })).sort((a, b) => a.time - b.time)
  }

  async function book(coin: string, nSigFigs?: 2 | 3 | 4 | 5) {
    const raw = await info<{ levels: [{ px: string; sz: string }[], { px: string; sz: string }[]]; time: number }>({ type: 'l2Book', coin, ...(nSigFigs ? { nSigFigs } : {}) })
    const side = (ls: { px: string; sz: string }[]) => ls.map(l => ({ price: +l.px, size: +l.sz }))
    return { bids: side(raw.levels[0]), asks: side(raw.levels[1]), time: raw.time }
  }

  /** Mark, oracle, funding, open interest and 24h volume for every perp, keyed by coin. */
  async function contexts() {
    const [meta, ctxs] = await info<[{ universe: { name: string }[] }, { markPx: string; oraclePx: string; funding: string; openInterest: string; dayNtlVlm: string; prevDayPx: string }[]]>({ type: 'metaAndAssetCtxs' })
    return new Map(meta.universe.map((u, i) => {
      const c = ctxs[i]
      return [u.name, { mark: +c.markPx, oracle: +c.oraclePx, funding: +c.funding, openInterest: +c.openInterest, dayVolume: +c.dayNtlVlm, prevDay: +c.prevDayPx }]
    }))
  }

  return { candles, funding, book, contexts }
}
