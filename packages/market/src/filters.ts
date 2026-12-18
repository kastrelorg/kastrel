import { adx, atr, ema, macd, relVolume, rsi, vwap } from './indicators.ts'
import { findSweeps, rangePosition, type Sweep } from './liquidity.ts'
import { killzone, type Killzone } from './sessions.ts'
import { findSwings } from './structure.ts'
import type { Candle } from './types.ts'

/*
 * Entry filters, fixed before they were tested and run by the backtest and the agent through this
 * one file, so the agent's checklist is exactly what was measured. Standard textbook settings, not
 * tuned: tuning on the same data would only find noise. docs/BACKTEST.md has what each one did.
 */

export type Side = 'long' | 'short'

export interface Series {
  candles: Candle[]
  barMs: number
  ema50: number[]
  ema200: number[]
  rsi: number[]
  adx: number[]
  plusDi: number[]
  minusDi: number[]
  macdHist: number[]
  atr: number[]
  vwap: number[]
  relVol: number[]
  sweeps: Sweep[]
}

export function computeSeries(candles: Candle[], barMs: number): Series {
  const a = atr(candles)
  const d = adx(candles)
  const closes = candles.map(c => c.c)
  return {
    candles, barMs,
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi: rsi(candles),
    adx: d.adx, plusDi: d.plusDi, minusDi: d.minusDi,
    macdHist: macd(candles).hist,
    atr: a,
    vwap: vwap(candles),
    relVol: relVolume(candles),
    sweeps: findSweeps(candles, findSwings(candles, 3), a),
  }
}

/** Killzones that count as active trading time; lunch and off-hours do not. */
const ACTIVE: Killzone[] = ['london', 'ny_am', 'ny_pm']
const SWEEP_BARS = 20

export interface Filter {
  name: string
  rule: string
  /** null when there is not enough history to judge */
  pass(s: Series, i: number, side: Side): boolean | null
}

const known = (...xs: number[]) => xs.every(x => !Number.isNaN(x))
const dir = (side: Side) => (side === 'long' ? 1 : -1)

export const FILTERS: Filter[] = [
  {
    name: 'trend_ema200',
    rule: 'Close on the trade side of the 200 EMA, and the 200 EMA sloping that way over the last 10 bars.',
    pass: (s, i, side) => (i < 10 || !known(s.ema200[i], s.ema200[i - 10]) ? null
      : dir(side) * (s.candles[i].c - s.ema200[i]) > 0 && dir(side) * (s.ema200[i] - s.ema200[i - 10]) > 0),
  },
  {
    name: 'adx_trending',
    rule: 'ADX(14) at 20 or above: the market is trending, whichever way.',
    pass: (s, i) => (known(s.adx[i]) ? s.adx[i] >= 20 : null),
  },
  {
    name: 'rsi_room',
    rule: 'RSI(14) not stretched toward the trade: below 70 for a long, above 30 for a short.',
    pass: (s, i, side) => (known(s.rsi[i]) ? (side === 'long' ? s.rsi[i] < 70 : s.rsi[i] > 30) : null),
  },
  {
    name: 'vwap_side',
    rule: "Close on the trade side of the day's VWAP (anchored at 00:00 UTC).",
    pass: (s, i, side) => dir(side) * (s.candles[i].c - s.vwap[i]) > 0,
  },
  {
    name: 'macd_agrees',
    rule: 'MACD(12, 26, 9) histogram on the trade side of zero.',
    pass: (s, i, side) => (known(s.macdHist[i]) ? dir(side) * s.macdHist[i] > 0 : null),
  },
  {
    name: 'sweep_first',
    rule: `Liquidity taken against the trade and reclaimed in the last ${SWEEP_BARS} bars: a swing low swept before a long, a swing high before a short.`,
    pass: (s, i, side) => s.sweeps.some(w => w.side === (side === 'long' ? 'sell_side' : 'buy_side') && w.reclaimedAt <= i && w.reclaimedAt > i - SWEEP_BARS),
  },
  {
    name: 'killzone',
    rule: 'Entry inside the London (02:00 to 05:00), New York AM (07:00 to 10:00) or New York PM (13:30 to 16:00) window, New York time.',
    // the order goes in at the next bar's open, so that is the time that counts
    pass: (s, i) => ACTIVE.includes(killzone(s.candles[i].t + s.barMs) as Killzone),
  },
  {
    name: 'discount_premium',
    rule: 'Long from the lower half of the range of the last 50 bars (discount), short from the upper half (premium).',
    pass: (s, i, side) => (side === 'long' ? rangePosition(s.candles, i) < 0.5 : rangePosition(s.candles, i) > 0.5),
  },
  {
    name: 'rel_volume',
    rule: 'Signal bar volume at or above the average of the 20 bars before it.',
    pass: (s, i) => (known(s.relVol[i]) ? s.relVol[i] >= 1 : null),
  },
]

export const checkFilters = (s: Series, i: number, side: Side): Record<string, boolean | null> =>
  Object.fromEntries(FILTERS.map(f => [f.name, f.pass(s, i, side)]))
