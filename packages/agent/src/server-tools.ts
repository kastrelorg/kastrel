import {
  bollinger, computeSeries, detectStructure, FIB, fibPrice, FILTERS, givenBack, highImpactNear, ichimoku, ICHIMOKU_SHIFT, INTERVAL_MS,
  killzone, lastLeg, newYorkClock, pivots, rangePosition, relevant, stochastic, supertrend, surprise, type Candle, type EconEvent, type Interval, type Structure,
} from '@kastrel/market'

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
  /** the same setup restricted to trades that passed a filter which held in the backtest */
  conditional?: { filter: string; n: number; winRate: number; ci: [number, number]; avgR: number }[]
}

export interface Sources {
  candles(market: string, interval: Interval, limit: number): Promise<Candle[]>
  book(market: string, depth: number): Promise<{ bids: { price: number; size: number }[]; asks: { price: number; size: number }[] }>
  stats(market: string): Promise<Record<string, number | string>>
  account(account: string): Promise<unknown>
  /** the caller's wallet contract: balances, operator, approved pools with price, allowance left */
  wallet(account: string): Promise<unknown>
  kolFeed(account: string, handle?: string): Promise<unknown>
  /** the big accounts' long and short size in one market, already trimmed for the model */
  positioning(market: string): Promise<unknown>
  setAlert(account: string, alert: { market: string; price: number; direction: 'above' | 'below'; note: string }): Promise<{ id: string }>
  baseRates: BaseRate[]
  /** docs/backtest/filter-evidence.json */
  filterEvidence: FilterEvidence[]
  calendar(from: number, to: number): Promise<EconEvent[]>
  now?: () => number
}

const nyFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function calendarReport(events: EconEvent[], now: number) {
  const guard = highImpactNear(events, now)
  return {
    newYorkNow: nyFormat.format(now),
    eventGuard: guard
      ? { active: true, release: `${guard.country} ${guard.title}`, minutes: Math.round((guard.at - now) / 60_000), note: 'New orders wait for the user from 30 minutes before a high-impact US release until 15 minutes after.' }
      : { active: false },
    releases: events.filter(relevant).map(e => ({
      time: e.at / 1000,
      newYork: nyFormat.format(e.at),
      inMinutes: Math.round((e.at - now) / 60_000),
      country: e.country,
      title: e.title,
      kind: e.kind,
      impact: e.impact,
      forecast: e.forecast?.raw ?? null,
      previous: e.previous?.raw ?? null,
      actual: e.actual?.raw ?? null,
      versusForecast: surprise(e)?.dir ?? null,
    })),
    note: 'Actual values come from FRED for the main US releases (CPI, PPI, payrolls, unemployment, retail sales, jobless claims, core PCE, GDP) once published there. Others, PMI included, show forecast and previous only; read the reaction from price.',
  }
}

export interface FilterEvidence {
  filter: string
  holds: boolean
  /** setup groups the filter held for; empty when it held for none */
  heldFor: string[]
  outOfSampleKeptR: number
  outOfSampleRemovedR: number
}

/** The 200 EMA needs history the chart does not show. */
const INDICATOR_CANDLES = 600

/**
 * Readings on the last closed candle, the way the filters were measured: a candle still forming
 * can flip every reading before it closes.
 */
export function indicatorReport(all: Candle[], interval: Interval, now: number, evidence: FilterEvidence[]) {
  const barMs = INTERVAL_MS[interval]
  const c = all.filter(k => k.t + barMs <= now)
  if (c.length < 60) throw new Error(`only ${c.length} closed ${interval} candles, need 60`)
  const s = computeSeries(c, barMs)
  const i = c.length - 1
  const bb = bollinger(c)
  const st = supertrend(c)
  const sto = stochastic(c)
  const cloud = ichimoku(c)
  const piv = pivots(c, barMs)
  const leg = lastLeg(c)
  // the cloud over this candle was computed 26 candles ago
  const spans = [cloud.spanA[i - ICHIMOKU_SHIFT] ?? NaN, cloud.spanB[i - ICHIMOKU_SHIFT] ?? NaN]
  const v = (x: number, d?: number) => (Number.isNaN(x) ? null : d === undefined ? px(x) : +x.toFixed(d))
  const checklist = (side: 'long' | 'short') => Object.fromEntries(FILTERS.map(f => [f.name, f.pass(s, i, side)]))
  const held = evidence.filter(e => e.holds)
  const clock = newYorkClock(now)
  const hhmm = `${String(Math.floor(clock.minute / 60)).padStart(2, '0')}:${String(clock.minute % 60).padStart(2, '0')}`
  return {
    interval,
    asOf: c[i].t / 1000,
    close: px(c[i].c),
    ema50: v(s.ema50[i]),
    ema200: v(s.ema200[i]),
    ema200SlopePctOver10Bars: i >= 10 ? v(((s.ema200[i] - s.ema200[i - 10]) / s.ema200[i - 10]) * 100, 3) : null,
    rsi14: v(s.rsi[i], 1),
    macdHist: v(s.macdHist[i]),
    adx14: { adx: v(s.adx[i], 1), plusDi: v(s.plusDi[i], 1), minusDi: v(s.minusDi[i], 1) },
    atr14: v(s.atr[i]),
    vwapToday: v(s.vwap[i]),
    bollinger20: { upper: v(bb.upper[i]), mid: v(bb.mid[i]), lower: v(bb.lower[i]) },
    supertrend10x3: { side: Number.isNaN(st.dir[i]) ? null : st.dir[i] > 0 ? 'up' : 'down', line: v(st.line[i]) },
    stochastic14: { k: v(sto.k[i], 1), d: v(sto.d[i], 1) },
    ichimokuCloud: spans.some(Number.isNaN) ? null : { top: v(Math.max(...spans)), bottom: v(Math.min(...spans)) },
    pivotPoints: { from: barMs >= 86_400_000 ? 'previous week' : 'previous UTC day', p: v(piv.p[i]), r1: v(piv.r1[i]), s1: v(piv.s1[i]), r2: v(piv.r2[i]), s2: v(piv.s2[i]), high: v(piv.high[i]), low: v(piv.low[i]) },
    fibLastMove: leg && {
      dir: leg.dir, from: { time: leg.from.time / 1000, price: px(leg.from.price) }, to: { time: leg.to.time / 1000, price: px(leg.to.price) },
      givenBack: +givenBack(leg, c[i].c).toFixed(3), levels: Object.fromEntries(FIB.map(r => [r, px(fibPrice(leg, r))])),
    },
    notBacktested: ['supertrend10x3', 'stochastic14', 'ichimokuCloud', 'pivotPoints', 'fibLastMove'],
    relVolume20: v(s.relVol[i], 2),
    rangePosition50: +rangePosition(c, i).toFixed(2),
    session: { newYork: hhmm, killzone: killzone(now) ?? 'off_hours' },
    recentSweeps: s.sweeps.filter(w => i - w.reclaimedAt <= 50).slice(-3)
      .map(w => ({ side: w.side, level: px(w.level), extreme: px(w.extreme), barsAgo: i - w.reclaimedAt })),
    filters: { long: checklist('long'), short: checklist('short') },
    backtest: !evidence.length
      ? 'No backtest evidence is loaded, so treat every filter as unproven.'
      : held.length
        ? `Held in the backtest: ${held.map(e => `${e.filter} (for ${e.heldFor.join(', ')})`).join('; ')}. The base rate with that filter applied is in detect_structure. Every other filter is context only.`
        : 'None of these filters improved the setups in the backtest. Use them to describe the market, never to raise confidence above the base rate.',
  }
}

const SETUP_OF: Record<string, string> = { choch: 'choch_retest', rbs: 'flip_retest', sbr: 'flip_retest', fvg: 'fvg_retrace' }
const px = (x: number) => +x.toPrecision(6)

export function summarize(s: Structure, candles: Candle[], interval: Interval, rates: BaseRate[]) {
  const last = candles.length - 1
  const rate = (kind: string) => {
    const r = rates.find(b => b.setup === SETUP_OF[kind] && b.interval === interval)
    if (!r) return undefined
    const round = (x: { winRate: number; ci: [number, number]; n: number; avgR: number }) =>
      ({ hitRate: +x.winRate.toFixed(3), interval95: x.ci.map(y => +y.toFixed(3)), cases: x.n, avgR: +x.avgR.toFixed(2) })
    const withFilter = r.conditional?.length ? Object.fromEntries(r.conditional.map(c => [c.filter, round(c)])) : undefined
    return { setup: r.setup, ...round(r), withFilter }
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
      case 'get_indicators': {
        const interval = input.interval as Interval
        return indicatorReport(await src.candles(market, interval, INDICATOR_CANDLES), interval, src.now?.() ?? Date.now(), src.filterEvidence)
      }
      case 'get_calendar': {
        const now = src.now?.() ?? Date.now()
        const back = (input.hours_back as number) * 3_600_000
        const ahead = (input.hours_ahead as number) * 3_600_000
        // the guard window reaches 30 minutes ahead and 15 back, whatever range was asked for
        const events = await src.calendar(now - Math.max(back, 15 * 60_000), now + Math.max(ahead, 30 * 60_000))
        const r = calendarReport(events, now)
        return { ...r, releases: r.releases.filter(x => x.time * 1000 >= now - back && x.time * 1000 <= now + ahead) }
      }
      case 'get_account':
        return src.account(account)
      case 'get_wallet':
        return src.wallet(account)
      case 'get_kol_feed':
        return src.kolFeed(account, input.handle as string | undefined)
      case 'get_positioning':
        return src.positioning(market)
      case 'set_alert':
        return src.setAlert(account, input as { market: string; price: number; direction: 'above' | 'below'; note: string })
      default:
        throw new Error(`${name} is not a server tool`)
    }
  }
}
