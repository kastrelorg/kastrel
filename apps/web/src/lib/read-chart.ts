import { adx, detectStructure, ema, fibPrice, givenBack, highImpactNear, lastLeg, rsi, type Candle, type EconEvent, type Interval, type Level } from '@kastrel/market'
import type { Market } from '@kastrel/paper-engine'
import { decimalsOf, duration, price, usd } from './format.ts'
import { outcome, sizeFor } from './sizing.ts'

/*
 * The rule-based read: what Kastrel can say about a chart from packages/market alone, without a
 * language model. It produces the same tool calls the Claude loop does (draw_on_chart, write_note,
 * propose_order), so the stage that performs them does not care who is asking.
 */

export interface Point { time: number; price: number }
export interface DrawInput {
  kind: 'level' | 'zone' | 'trendline' | 'bos' | 'choch' | 'rbs' | 'sbr' | 'fvg' | 'fib' | 'label'
  points: Point[]
  label: string
  tone: 'support' | 'resistance' | 'neutral'
  basis: string
}
export interface WrongIf { close: 'above' | 'below'; price: number }
export interface NoteInput { at: Point; title: string; text: string; basis: string; wrong_if?: WrongIf; reply_to?: string }
export interface OrderInput {
  market: string; side: 'long' | 'short'; type: 'market' | 'limit' | 'stop'; margin: number; leverage: number
  /** the trigger of a limit or stop order */
  price?: number
  stop_loss: number; take_profit?: number; confidence: number; thesis: string
}

export type Step =
  | { tool: 'say'; text: string }
  | { tool: 'draw_on_chart'; input: DrawInput }
  | { tool: 'write_note'; input: NoteInput }
  | { tool: 'propose_order'; input: OrderInput }

export interface Rate { setup: string; interval: string; n: number; winRate: number }

export interface ReadArgs {
  market: Market
  interval: Interval
  barMs: number
  candles: Candle[]
  rates: Rate[]
  events: EconEvent[]
  now: number
  /** the live mark. An order opens there, not at the close of the last candle. */
  price?: number
  equity: number
  maxMargin: number
  maxLeverage: number
}

export const MIN_CANDLES = 60
/** the share of equity a stop may cost in anything Kastrel sizes by rule */
const RISK = 0.005
const sec = (ms: number) => Math.floor(ms / 1000)
const tidy = (x: number) => +x.toPrecision(7)

export function readChart(a: ReadArgs): Step[] {
  const c = a.candles.filter(k => k.t + a.barMs <= a.now).slice(-500)
  if (c.length < MIN_CANDLES) return [{ tool: 'say', text: `Only ${c.length} closed candles here. I need ${MIN_CANDLES} before I can read it.` }]

  const id = a.market.id
  const px = (x: number) => price(id, x)
  const s = detectStructure(c)
  const last = c.length - 1
  const close = c[last].c
  const tol = 0.35 * s.atr
  const steps: Step[] = [{ tool: 'say', text: `Reading ${id} on ${a.interval}, the last ${c.length} closed candles.` }]
  const draw = (input: DrawInput) => steps.push({ tool: 'draw_on_chart', input: { ...input, points: input.points.map(p => ({ time: p.time, price: tidy(p.price) })) } })
  const note = (input: NoteInput) => steps.push({ tool: 'write_note', input: { ...input, at: { time: input.at.time, price: tidy(input.at.price) }, wrong_if: input.wrong_if && { ...input.wrong_if, price: tidy(input.wrong_if.price) } } })
  const drawn: number[] = []
  const near = (p: number) => drawn.some(d => Math.abs(d - p) < tol)

  // 1. who is in control
  const b = s.breaks.at(-1)
  if (b) {
    const up = b.dir === 'up'
    const from = s.swings.find(w => w.id === b.swingId)
    const opposite = s.swings.filter(w => w.kind === (up ? 'low' : 'high') && (up ? w.price < close : w.price > close)).at(-1)
    draw({ kind: b.kind, points: [{ time: sec(from?.time ?? b.time), price: b.level }, { time: sec(b.time), price: b.level }], label: b.kind === 'choch' ? 'CHoCH' : 'BOS', tone: up ? 'support' : 'resistance', basis: b.id })
    drawn.push(b.level)
    const side = up ? 'above' : 'below'
    const swing = up ? 'swing high' : 'swing low'
    note({
      at: { time: sec(b.time), price: b.level },
      title: b.kind === 'choch' ? `Character changed, ${up ? 'up' : 'down'}` : `Trend is ${up ? 'up' : 'down'}`,
      text: b.kind === 'choch'
        ? `Closed ${side} ${px(b.level)}, the last ${swing}, against the old trend. First sign that ${up ? 'sellers' : 'buyers'} lost control, not proof of a new trend.`
        : `Closed ${side} ${px(b.level)}, the last ${swing}, with the trend.${opposite ? ` ${up ? 'Buyers' : 'Sellers'} stay in control while ${px(opposite.price)} holds.` : ''}`,
      basis: b.id,
      wrong_if: opposite && { close: up ? 'below' : 'above', price: opposite.price },
    })
  }

  // 2. the freshest broken level that held from the other side
  const f = s.flips.at(-1)
  const flip = f && last - f.index <= 60 ? f : undefined
  const rate = (setup: string) => a.rates.find(r => r.setup === setup && r.interval === a.interval)
  if (flip && !near(flip.price)) {
    const up = flip.kind === 'rbs'
    const r = rate('flip_retest')
    draw({ kind: flip.kind, points: [{ time: sec(c[flip.brokeAt].t), price: flip.price }], label: flip.kind.toUpperCase(), tone: up ? 'support' : 'resistance', basis: flip.id })
    drawn.push(flip.price)
    note({
      at: { time: sec(flip.time), price: flip.price },
      title: up ? 'Old resistance held as support' : 'Old support held as resistance',
      text: `Price broke ${px(flip.price)}, came back and held it.${r ? ` In our backtest this reached 2R before the stop ${Math.round(r.winRate * 100)}% of the time (${r.n} cases): no edge after fees.` : ''}`,
      basis: flip.id,
      wrong_if: { close: up ? 'below' : 'above', price: up ? flip.price - tol : flip.price + tol },
    })
  }

  // 3. the nearest level either side, respected at least twice
  const levels = s.levels.filter(l => l.touches >= 2 && !near(l.price))
  const support = levels.filter(l => l.price < close).at(0)
  const resistance = levels.filter(l => l.price >= close).at(-1)
  const drawLevel = (l: Level, role: 'support' | 'resistance') => {
    draw({ kind: 'level', points: [{ time: sec(c[l.firstIndex].t), price: l.price }], label: `${role === 'support' ? 'Support' : 'Resistance'} x${l.touches}`, tone: role, basis: l.id })
    drawn.push(l.price)
  }
  if (support) drawLevel(support, 'support')
  if (resistance) drawLevel(resistance, 'resistance')
  const closest = [support, resistance].filter(l => l !== undefined).sort((x, y) => Math.abs(x.price - close) - Math.abs(y.price - close))[0]
  if (closest) {
    const below = closest === support
    note({
      at: { time: sec(c[closest.lastIndex].t), price: closest.price },
      title: `${below ? 'Support' : 'Resistance'}, ${closest.touches} touches`,
      text: `Price turned around ${px(closest.price)} ${closest.touches} times. It sits ${(Math.abs(close - closest.price) / s.atr).toFixed(1)} average candles ${below ? 'below' : 'above'} the last close.`,
      basis: closest.id,
      wrong_if: { close: below ? 'below' : 'above', price: below ? closest.price - tol : closest.price + tol },
    })
  }

  // 4. the nearest gap price has not come back to
  const gap = s.gaps.filter(g => g.filledAt === undefined)
    .map(g => ({ g, d: Math.abs((g.top + g.bottom) / 2 - close) }))
    .filter(x => x.d < 4 * s.atr).sort((x, y) => x.d - y.d)[0]?.g
  if (gap) draw({ kind: 'fvg', points: [{ time: sec(c[gap.index - 1].t), price: gap.top }, { time: sec(c[last].t), price: gap.bottom }], label: 'FVG', tone: gap.dir === 'up' ? 'support' : 'resistance', basis: gap.id })

  // 5. context, in words
  const r14 = rsi(c).at(-1)!
  const trend = adx(c).adx.at(-1)!
  const slow = ema(c.map(k => k.c), 200).at(-1)!
  const leg = lastLeg(c)
  const context = [
    Number.isNaN(slow) ? '' : `${close > slow ? 'Above' : 'Below'} the 200 EMA`,
    `RSI ${Math.round(r14)}${r14 > 70 ? ', stretched up' : r14 < 30 ? ', stretched down' : ''}`,
    `ADX ${Math.round(trend)}, ${trend >= 20 ? 'trending' : 'ranging'}`,
    leg && `${Math.round(givenBack(leg, close) * 100)}% of the last big move given back`,
  ].filter(Boolean).join('. ')
  steps.push({ tool: 'say', text: `${context}. This describes the market; it is not a reason to trade.` })

  const guard = highImpactNear(a.events, a.now)
  const next = a.events.find(e => e.country === 'USD' && e.impact === 'high' && e.at > a.now && e.at - a.now < 24 * 3_600_000)
  if (guard) steps.push({ tool: 'say', text: `US ${guard.title} is too close to open anything new without you.` })
  else if (next) steps.push({ tool: 'say', text: `US ${next.title} is due in ${duration(next.at - a.now)}${next.forecast ? `, forecast ${next.forecast.raw}` : ''}.` })

  // 6. an order only while a setup is fresh
  const fresh = flip && last - flip.index <= 3 ? { long: flip.kind === 'rbs', level: flip.price, setup: 'flip_retest', name: flip.kind.toUpperCase() }
    : b?.kind === 'choch' && last - b.index <= 10 && Math.abs(close - b.level) <= s.atr ? { long: b.dir === 'up', level: b.level, setup: 'choch_retest', name: 'CHoCH' } : undefined
  const order = fresh && propose(a, a.price ?? close, s.atr, fresh)
  if (order) steps.push({ tool: 'propose_order', input: order })
  else steps.push({ tool: 'say', text: 'No fresh setup here, so no order from me. Waiting is a position too.' })
  return steps
}

export const FIB_BASIS = 'fib:last-move'

/** A fib of the last big move, with one note on it. Drawn only when the user asks. */
export function fibSteps(a: Pick<ReadArgs, 'market' | 'interval' | 'barMs' | 'candles' | 'now'>): Step[] {
  const c = a.candles.filter(k => k.t + a.barMs <= a.now)
  const leg = lastLeg(c)
  if (!leg) return [{ tool: 'say', text: 'There is no move big enough to measure here. Try a higher interval.' }]
  const px = (x: number) => price(a.market.id, x)
  const at = (p: { time: number; price: number }): Point => ({ time: sec(p.time), price: tidy(p.price) })
  const up = leg.dir === 'up'
  return [
    { tool: 'draw_on_chart', input: { kind: 'fib', points: [at(leg.from), at(leg.to)], label: 'Fib', tone: 'neutral', basis: FIB_BASIS } },
    {
      tool: 'write_note',
      input: {
        at: at(leg.to), title: `Fib of the last move ${leg.dir}`,
        text: `Price ran from ${px(leg.from.price)} ${up ? 'up' : 'down'} to ${px(leg.to.price)} and has given back ${Math.round(givenBack(leg, c.at(-1)!.c) * 100)}% of it. The part many people watch is ${px(fibPrice(leg, 0.5))} to ${px(fibPrice(leg, 0.618))}.`,
        basis: FIB_BASIS, wrong_if: { close: up ? 'below' : 'above', price: tidy(leg.from.price) },
      },
    },
    { tool: 'say', text: 'Many traders watch the same lines, which is most of why they matter.' },
  ]
}

/** Sized from the stop: a hit costs half a percent of equity, or less when a limit bites first. */
function propose(a: ReadArgs, entry: number, atr: number, f: { long: boolean; level: number; setup: string; name: string }): OrderInput | undefined {
  const r = a.rates.find(x => x.setup === f.setup && x.interval === a.interval)
  if (!r) return undefined
  const stop = f.long ? f.level - 0.6 * atr : f.level + 0.6 * atr
  const risk = f.long ? entry - stop : stop - entry
  // closer than half a candle is noise, and past the stop there is no trade left
  if (risk < 0.5 * atr || risk > 3 * atr) return undefined
  const side = f.long ? 'long' : 'short'
  const size = sizeFor(a.market, { side, entry, stop, risk: a.equity * RISK, maxMargin: a.maxMargin, maxLeverage: a.maxLeverage })
  if (!size || size.margin * size.leverage < 100) return undefined
  return {
    market: a.market.id, side, type: 'market', margin: size.margin, leverage: size.leverage,
    stop_loss: tidy(stop), take_profit: tidy(f.long ? entry + 2 * risk : entry - 2 * risk),
    confidence: +r.winRate.toFixed(2),
    thesis: `${f.name} retest at ${price(a.market.id, f.level)}. Wrong past ${price(a.market.id, stop)}. My confidence is only the base rate from ${r.n} past cases, so this is a coin flip with a plan, not an edge.`,
  }
}

export interface SizeArgs extends Pick<ReadArgs, 'market' | 'barMs' | 'candles' | 'now' | 'equity' | 'maxMargin' | 'maxLeverage'> {
  side: 'long' | 'short'
  entry: number
  /** the user's own stop, kept when it is on the right side of the entry */
  stop?: number
}
export type Suggested = { margin: number; leverage: number; stop: number; target: number; why: string } | { why: string }

/** A stop and a size for a trade the user picked. It says nothing about whether the trade is a good one. */
export function suggestTrade(a: SizeArgs): Suggested {
  const c = a.candles.filter(k => k.t + a.barMs <= a.now).slice(-500)
  if (c.length < MIN_CANDLES) return { why: `Only ${c.length} closed candles here. I need ${MIN_CANDLES} to find a place for the stop.` }
  const { swings, atr } = detectStructure(c)
  const long = a.side === 'long'
  const px = (x: number) => price(a.market.id, x)
  const below = (x: number) => (long ? a.entry - x : x - a.entry)
  const past = (from: number, by: number) => +(long ? from - by : from + by).toFixed(decimalsOf(a.market.id))

  const kept = a.stop !== undefined && below(a.stop) > 0 ? a.stop : undefined
  const swing = kept ? undefined : swings.filter(w => w.kind === (long ? 'low' : 'high') && below(w.price) > 0 && below(w.price) <= 2.5 * atr).at(-1)
  const stop = kept ?? (swing ? past(swing.price, 0.5 * atr) : past(a.entry, 1.5 * atr))
  const place = kept ? `I kept your stop at ${px(stop)}.`
    : swing ? `Stop at ${px(stop)}, half an average candle past the last ${long ? 'dip' : 'peak'} at ${px(swing.price)}.`
    : `No recent ${long ? 'dip' : 'peak'} is close enough, so the stop is one and a half average candles away, at ${px(stop)}.`

  const size = sizeFor(a.market, { ...a, stop, risk: a.equity * RISK })
  if (!size) return { why: `${place} There is no size that fits it inside my limits.` }
  const { margin, leverage } = size
  const loss = outcome(a.market, { side: a.side, entry: a.entry, margin, leverage, stop }).atStop
  const small = margin * leverage < 0.95 * size.wanted
  return {
    margin, leverage, stop, target: past(a.entry, -2 * below(stop)),
    why: `${place} ${usd(margin, 0)} at ${leverage}x${loss === null ? '' : ` loses about ${usd(-loss, 0)} there`}.${small ? ' My limits keep it that small.' : ''} This is a size, not a reason to trade.`,
  }
}

/** Says on the note itself when a candle closes past the price that proves it wrong. */
export function verdict(n: { wrongIf?: WrongIf; brokenAt?: number; createdAt: number }, candle: Candle, barMs: number, market: string, interval: string): string | null {
  if (!n.wrongIf || n.brokenAt !== undefined || candle.t + barMs <= n.createdAt) return null
  const { close, price: p } = n.wrongIf
  if (close === 'above' ? candle.c <= p : candle.c >= p) return null
  return `A ${interval} candle closed at ${price(market, candle.c)}, ${close} ${price(market, p)}. This read was wrong.`
}
