import { parsePredictedFundings, type Holding, type MarketRow, type RawPredicted } from './stats.ts'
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

  /** Every perp that still trades, open interest in USD. Delisted ones are left out. */
  async function markets(): Promise<MarketRow[]> {
    const [meta, ctxs] = await info<[{ universe: { name: string; maxLeverage: number; isDelisted?: boolean }[] }, { markPx: string; funding: string; openInterest: string; dayNtlVlm: string; prevDayPx: string }[]]>({ type: 'metaAndAssetCtxs' })
    if (meta.universe.length !== ctxs.length) throw new Error(`metaAndAssetCtxs: ${meta.universe.length} names, ${ctxs.length} contexts`)
    return meta.universe.flatMap((u, i) => {
      if (u.isDelisted) return []
      const c = ctxs[i]
      const mark = +c.markPx
      return [{ coin: u.name, mark, prevDay: +c.prevDayPx, dayVolume: +c.dayNtlVlm, openInterest: +c.openInterest * mark, funding: +c.funding, maxLeverage: u.maxLeverage }]
    })
  }

  /** Next funding on Hyperliquid, Binance and Bybit, hourly. */
  const predictedFundings = async () => parsePredictedFundings(await info<RawPredicted>({ type: 'predictedFundings' }))

  /** Open positions on the main venue. Builder venues ("xyz:GOOGL") need a read of their own. */
  async function positions(user: string): Promise<Holding[]> {
    const s = await info<{ assetPositions: { position: { coin: string; szi: string; positionValue: string; unrealizedPnl: string; liquidationPx: string | null; leverage: { value: number } } }[] }>({ type: 'clearinghouseState', user })
    return s.assetPositions.map(({ position: p }) => ({ coin: p.coin, size: +p.szi, value: +p.positionValue, pnl: +p.unrealizedPnl, leverage: p.leverage.value, liquidation: p.liquidationPx === null ? null : +p.liquidationPx }))
  }

  /** The accounts a vault trades through. Hyperliquid's own vault, HLP, works through several. */
  async function vaultChildren(vault: string): Promise<string[]> {
    const d = await info<{ relationship?: { type: string; data?: { childAddresses?: string[] } } }>({ type: 'vaultDetails', vaultAddress: vault })
    const list = d.relationship?.data?.childAddresses
    if (d.relationship?.type !== 'parent' || !Array.isArray(list)) throw new Error(`vaultDetails: ${vault} lists no child accounts`)
    return list.map(a => a.toLowerCase())
  }

  return { candles, funding, book, contexts, markets, predictedFundings, positions, vaultChildren }
}
