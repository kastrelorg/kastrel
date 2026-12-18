import { detectStructure, type Candle, type Interval, type Structure } from '@kestrel/market'

/*
 * Server-side tool implementations. Data comes in through `Sources` so the same code runs against
 * the live worker feed, a test fake, or recorded data. Results are trimmed for the model: it needs
 * the levels and events near price, not every swing of the last 1000 candles.
 */

export interface BaseRate {
  setup: string
  interval: string
  n: number
  winRate: number
  ci: [number, number]
  avgR: number
}

export interface Sources {
  candles(market: string, interval: Interval, limit: number): Promise<Candle[]>
  book(market: string, depth: number): Promise<{ bids: { price: number; size: number }[]; asks: { price: number; size: number }[] }>
  stats(market: string): Promise<Record<string, number | string>>
  account(account: string): Promise<unknown>
  kolFeed(account: string, handle?: string): Promise<unknown>
  setAlert(account: string, alert: { market: string; price: number; direction: 'above' | 'below'; note: string }): Promise<{ id: string }>
  baseRates: BaseRate[]
}

const SETUP_OF: Record<string, string> = { choch: 'choch_retest', rbs: 'flip_retest', sbr: 'flip_retest', fvg: 'fvg_retrace' }
const px = (x: number) => +x.toPrecision(6)

export function summarize(s: Structure, candles: Candle[], interval: Interval, rates: BaseRate[]) {
  const last = candles.length - 1
  const rate = (kind: string) => {
    const r = rates.find(b => b.setup === SETUP_OF[kind] && b.interval === interval)
    return r ? { setup: r.setup, hitRate: +r.winRate.toFixed(3), interval95: r.ci.map(x => +x.toFixed(3)), cases: r.n, avgR: +r.avgR.toFixed(2) } : undefined
  }
  return {
    interval,
    close: px(candles[last].c),
    atr: px(s.atr),
    trend: s.trend,
    levels: s.levels.map(l => ({ id: l.id, price: px(l.price), touches: l.touches, role: l.role })),
    breaks: s.breaks.slice(-6).map(b => ({ id: b.id, kind: b.kind, dir: b.dir, time: b.time / 1000, level: px(b.level), barsAgo: last - b.index, baseRate: b.kind === 'choch' ? rate('choch') : undefined })),
    flips: s.flips.slice(-4).map(f => ({ id: f.id, kind: f.kind, levelId: f.levelId, price: px(f.price), time: f.time / 1000, barsAgo: last - f.index, baseRate: rate(f.kind) })),
    openGaps: s.gaps.filter(g => g.filledAt === undefined).slice(-5).map(g => ({ id: g.id, dir: g.dir, top: px(g.top), bottom: px(g.bottom), time: g.time / 1000, barsAgo: last - g.index, baseRate: rate('fvg') })),
    swings: s.swings.slice(-6).map(w => ({ id: w.id, kind: w.kind, price: px(w.price), time: w.time / 1000 })),
  }
}

export function makeServerTools(src: Sources) {
  return async function runServer(account: string, name: string, input: Record<string, unknown>): Promise<unknown> {
    const market = input.market as string
    switch (name) {
      case 'get_market':
        return src.stats(market)
      case 'get_candles': {
        const c = await src.candles(market, input.interval as Interval, input.limit as number)
        // [time, open, high, low, close, volume]: a third of the tokens of named fields
        return { columns: ['t', 'o', 'h', 'l', 'c', 'v'], rows: c.map(k => [k.t / 1000, px(k.o), px(k.h), px(k.l), px(k.c), Math.round(k.v)]) }
      }
      case 'get_orderbook': {
        const b = await src.book(market, input.depth as number)
        const bid = b.bids[0]?.price
        const ask = b.asks[0]?.price
        return { ...b, mid: bid && ask ? px((bid + ask) / 2) : null, spreadBps: bid && ask ? +((((ask - bid) / bid) * 1e4).toFixed(2)) : null }
      }
      case 'detect_structure': {
        const interval = input.interval as Interval
        const c = await src.candles(market, interval, input.lookback as number)
        return summarize(detectStructure(c), c, interval, src.baseRates)
      }
      case 'get_account':
        return src.account(account)
      case 'get_kol_feed':
        return src.kolFeed(account, input.handle as string | undefined)
      case 'set_alert':
        return src.setAlert(account, input as { market: string; price: number; direction: 'above' | 'below'; note: string })
      default:
        throw new Error(`${name} is not a server tool`)
    }
  }
}
