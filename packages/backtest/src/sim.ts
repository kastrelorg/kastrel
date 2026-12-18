import { detectStructure, INTERVAL_MS, type Candle, type Interval, type Structure } from '@kestrel/market'
import {
  applyFunding, DEFAULT_GUARDS, liquidationPrice, newVenue, onQuote, submitClose, submitOpen, tierFor,
  type Ctx, type EngineEvent, type Market, type Position,
} from '@kestrel/paper-engine'
import { barPath, withTriggers } from './path.ts'
import type { Signal, Strategy } from './strategies.ts'

/*
 * Replays candles through the real paper engine and its guards, one strategy per run. A signal
 * comes from the bar that just closed and fills at the next bar's open, so nothing sees the future.
 */

export type Sizing =
  /** margin sized so hitting the stop costs `riskPct` of equity */
  | { mode: 'risk'; riskPct: number; leverage: number }
  /** a fixed share of equity as margin at a fixed leverage, the way most people actually size */
  | { mode: 'margin'; marginPct: number; leverage: number; stops: 'structural' | 'none' }

export interface RunOptions {
  candles: Candle[]
  structures: (Structure | null)[]
  interval: Interval
  market: Market
  strategy: Strategy
  sizing: Sizing
  startEquity?: number
  window?: number
  funding?: { time: number; rate: number }[]
}

export interface Trade {
  setup: string
  side: 'long' | 'short'
  openedAt: number
  closedAt: number
  entry: number
  exit: number
  stop?: number
  target?: number
  leverage: number
  margin: number
  notional: number
  fees: number
  funding: number
  net: number
  /** net result in units of the risk planned at entry */
  r: number
  reason: string
  mfe: number
  mae: number
}

export interface RunResult {
  trades: Trade[]
  equity: { t: number; v: number }[]
  signals: number
  rejected: Record<string, number>
}

export const WINDOW = 300
const ACC = 'bt'

/** Structure for every bar, computed once and shared by every strategy run on the same candles. */
export function precompute(candles: Candle[], window = WINDOW, from = window): (Structure | null)[] {
  return candles.map((_, i) => (i + 1 >= from ? detectStructure(candles.slice(Math.max(0, i + 1 - window), i + 1)) : null))
}

interface Open {
  signal: Signal
  margin: number
  fee: number
  risk: number
}

export function run(o: RunOptions): RunResult {
  const window = o.window ?? WINDOW
  const start = o.startEquity ?? 10_000
  const barMs = INTERVAL_MS[o.interval]
  const v = newVenue({ ...DEFAULT_GUARDS })
  v.state.balances.set(ACC, start)
  let ids = 0
  const ctx = (price: number, now: number): Ctx => ({ market: o.market, quote: { spot: price, mark: price, ts: now }, now, id: () => `t${++ids}` })

  const result: RunResult = { trades: [], equity: [], signals: 0, rejected: {} }
  const live = new Map<string, Open>()
  const reject = (reason: string) => (result.rejected[reason] = (result.rejected[reason] ?? 0) + 1)
  let pending: Signal | null = null
  let f = 0

  const record = (e: EngineEvent, fallbackReason?: string) => {
    if (e.type !== 'closed') return
    const meta = live.get(e.position.id)!
    live.delete(e.position.id)
    const p = e.position
    const net = e.payout - meta.margin - meta.fee
    result.trades.push({
      setup: meta.signal.setup, side: p.side, openedAt: p.openedAt, closedAt: e.at, entry: p.entry, exit: e.fill,
      stop: p.stopLoss, target: p.takeProfit, leverage: p.leverage, margin: meta.margin, notional: p.qty * p.entry,
      fees: meta.fee + e.fee, funding: p.fundingPaid, net, r: net / meta.risk, reason: fallbackReason ?? e.reason, mfe: p.mfe, mae: p.mae,
    })
  }

  const equityAt = (price: number) => {
    let eq = v.state.balances.get(ACC) ?? 0
    for (const p of v.state.positions.values()) eq += p.margin + (p.side === 'long' ? price - p.entry : p.entry - price) * p.qty
    return eq
  }

  const firstBar = Math.max(1, window - 1)
  for (let i = firstBar; i < o.candles.length; i++) {
    const bar = o.candles[i]

    // hourly funding that settled since the last bar, at this bar's open
    while (o.funding && f < o.funding.length && o.funding[f].time <= bar.t) {
      if (o.funding[f].time > o.candles[firstBar].t) applyFunding(v.state, o.funding[f].rate, ctx(bar.o, bar.t))
      f++
    }

    if (pending) {
      openAt(pending, bar.o, bar.t)
      pending = null
    }

    const triggers: number[] = []
    for (const p of v.state.positions.values()) {
      triggers.push(liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage))
      if (p.stopLoss !== undefined) triggers.push(p.stopLoss)
      if (p.takeProfit !== undefined) triggers.push(p.takeProfit)
    }
    const points = withTriggers(barPath(bar), triggers)
    points.forEach((price, k) => {
      for (const e of onQuote(v, ctx(price, bar.t + Math.floor((k / points.length) * barMs)))) record(e)
    })
    result.equity.push({ t: bar.t, v: equityAt(bar.c) })

    const s = o.structures[i]
    if (i < o.candles.length - 1 && s && v.state.positions.size === 0) {
      const sig = o.strategy.next(o.candles.slice(Math.max(0, i + 1 - window), i + 1), s)
      if (sig) {
        result.signals++
        pending = sig
      }
    }
  }

  // anything still open is closed at the last price so it shows up in the numbers
  const end = o.candles.at(-1)!
  for (const p of [...v.state.positions.values()]) record(submitClose(v, ACC, p.id, 'user', ctx(end.c, end.t + barMs)), 'end_of_data')
  return result

  function openAt(sig: Signal, price: number, now: number) {
    const equity = v.state.balances.get(ACC) ?? 0
    const long = sig.side === 'long'
    if (long ? price <= sig.stop : price >= sig.stop) return reject('gapped_past_stop')
    const stopDist = Math.abs(price - sig.stop) / price
    const sz = o.sizing
    let margin: number
    let leverage = sz.leverage
    let useStop = true
    if (sz.mode === 'risk') {
      margin = (equity * sz.riskPct) / stopDist / leverage
    } else {
      margin = equity * sz.marginPct
      useStop = sz.stops === 'structural'
    }
    margin = Math.min(margin, equity * 0.9)
    const cap = tierFor(o.market, leverage)?.maxNotional ?? 0
    if (margin * leverage > cap) margin = cap / leverage
    const e = submitOpen(v, {
      account: ACC, market: o.market.id, side: sig.side, margin, leverage,
      stopLoss: useStop ? sig.stop : undefined, takeProfit: sig.target, by: 'agent',
    }, ctx(price, now))
    if (e.type === 'rejected') return reject(e.reason)
    if (e.type !== 'opened') return
    const p: Position = e.position
    const risk = useStop ? p.qty * Math.abs(p.entry - sig.stop) : margin
    live.set(p.id, { signal: sig, margin, fee: e.fee, risk })
  }
}
