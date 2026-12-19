import {
  CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type Logical, type MouseEventParams, type SeriesType, type UTCTimestamp,
} from 'lightweight-charts'
import { bollinger, ema, macd, rsi, vwap, type Candle } from '@kestrel/market'
import { clock, num, when } from '../format.ts'
import type { Mark } from '../marks.ts'
import type { Point } from '../read-chart.ts'
import { Countdown, Drawings, type Project } from './drawings.ts'
import { alpha, C } from './theme.ts'

/*
 * The chart itself, outside React: candles, indicators, drawings, and where things sit on screen.
 * React draws the toolbars around it and is told only about clicks and frames.
 */

export const INDICATORS = [
  { id: 'ema50', name: 'EMA 50', color: C.ema50, pane: 'main' },
  { id: 'ema200', name: 'EMA 200', color: C.ema200, pane: 'main' },
  { id: 'vwap', name: 'VWAP, daily', color: C.vwap, pane: 'main' },
  { id: 'bollinger', name: 'Bollinger 20, 2', color: C.band, pane: 'main' },
  { id: 'volume', name: 'Volume', color: C.mute, pane: 'main' },
  { id: 'rsi', name: 'RSI 14', color: C.ema200, pane: 'own' },
  { id: 'macd', name: 'MACD 12, 26, 9', color: C.ema50, pane: 'own' },
] as const
export type IndicatorId = (typeof INDICATORS)[number]['id']

export interface Hover { candle: Candle; prev?: Candle; values: Partial<Record<IndicatorId, number[]>> }
export interface PriceLine { id: string; price: number; color: string; title: string; dashed?: boolean }

export interface StageEvents {
  hover(h: Hover): void
  move(p: Point | null): void
  click(p: Point, hit: string | null): void
  frame(p: Project): void
  needOlder(): void
}

const sec = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp
const BARS = 130
const ROOM = 9

type Line = { series: ISeriesApi<SeriesType>; values: (c: Candle[]) => ({ value: number; color?: string } | null)[] }

export class Stage {
  private chart: IChartApi
  private candles: ISeriesApi<'Candlestick'>
  private on: StageEvents
  private list: Candle[] = []
  private barMs: number
  private lines = new Map<IndicatorId, Line[]>()
  private cache = new Map<IndicatorId, number[][]>()
  private drawings: Drawings
  private countdown: Countdown
  private priceLines = new Map<string, { line: IPriceLine; key: string }>()
  private tick: ReturnType<typeof setInterval>
  private asking = false
  private box: HTMLElement

  constructor(el: HTMLElement, decimals: number, barMs: number, on: StageEvents) {
    this.on = on
    this.box = el
    this.barMs = barMs
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: C.bg }, textColor: C.mute, fontSize: 11,
        fontFamily: '"Geist Mono", ui-monospace, monospace',
        panes: { separatorColor: C.line, separatorHoverColor: alpha(C.mute, 0.2), enableResize: true },
      },
      localization: { timeFormatter: (t: UTCTimestamp) => (barMs < 86_400_000 ? when(t * 1000) : when(t * 1000).slice(0, 6)) },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.faint, width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2a3845' },
        horzLine: { color: C.faint, width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2a3845' },
      },
      rightPriceScale: { borderColor: C.line, scaleMargins: { top: 0.12, bottom: 0.2 }, minimumWidth: 68 },
      timeScale: { borderColor: C.line, timeVisible: barMs < 86_400_000, secondsVisible: false, rightOffset: ROOM, minBarSpacing: 1.5 },
    })
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false,
      priceLineColor: C.faint, priceLineStyle: LineStyle.Dotted,
      priceFormat: { type: 'custom', minMove: 10 ** -decimals, formatter: (x: number) => num(x, decimals) },
    })
    this.drawings = new Drawings(() => this.project(), () => this.frame())
    this.candles.attachPrimitive(this.drawings)
    this.countdown = new Countdown(p => this.candles.priceToCoordinate(p))
    this.candles.attachPrimitive(this.countdown)

    this.chart.subscribeCrosshairMove(p => this.moved(p))
    el.addEventListener('pointerdown', this.pressed)
    el.addEventListener('pointerup', this.released)
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => {
      if (r && r.from < 40 && this.list.length && !this.asking) {
        this.asking = true
        on.needOlder()
      }
    })
    this.tick = setInterval(() => this.clockTick(), 1000)
  }

  destroy() {
    clearInterval(this.tick)
    this.box.removeEventListener('pointerdown', this.pressed)
    this.box.removeEventListener('pointerup', this.released)
    this.chart.remove()
  }

  // ---- data

  setCandles(list: Candle[]) {
    const first = !this.list.length
    const grewBy = first ? 0 : list.findIndex(c => c.t === this.list[0].t)
    const range = this.chart.timeScale().getVisibleLogicalRange()
    this.list = list
    this.asking = false
    this.candles.setData(list.map(bar))
    this.cache.clear()
    for (const id of this.lines.keys()) this.fill(id)
    if (first) this.reset()
    else if (grewBy > 0 && range) this.chart.timeScale().setVisibleLogicalRange({ from: range.from + grewBy, to: range.to + grewBy })
    this.clockTick()
    this.hoverLast()
  }

  /** The newest candle, changed or new. Indicators are brought up to date on it alone. */
  updateLast(list: Candle[]) {
    this.list = list
    const c = list.at(-1)!
    this.candles.update(bar(c))
    this.cache.clear()
    for (const [id, lines] of this.lines) {
      // the averages need history, but a thousand candles is enough for all of them to agree
      const part = list.slice(-1000)
      lines.forEach(l => {
        const v = l.values(part).at(-1)
        if (v) l.series.update({ time: sec(c.t), ...v })
      })
      this.cache.delete(id)
    }
    this.clockTick()
    if (!this.hovering) this.hoverLast()
  }

  noOlder() {
    // the venue has nothing earlier: stop asking for this view
    this.asking = true
  }

  reset() {
    const n = this.list.length
    const bars = Math.min(BARS, Math.max(50, Math.round(this.box.clientWidth / 8)))
    this.chart.priceScale('right').applyOptions({ autoScale: true })
    this.chart.timeScale().setVisibleLogicalRange({ from: n - bars, to: n + ROOM })
  }

  // ---- indicators

  setIndicators(on: IndicatorId[]) {
    for (const [id, lines] of [...this.lines]) {
      if (on.includes(id)) continue
      for (const l of lines) this.chart.removeSeries(l.series)
      this.lines.delete(id)
    }
    // own panes are rebuilt in one order, so RSI never lands inside the MACD pane
    for (const { id } of INDICATORS) if (on.includes(id) && !this.lines.has(id)) this.add(id)
    const panes = this.chart.panes()
    panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 5 : 1.2))
  }

  private add(id: IndicatorId) {
    const line = (color: string, pane = 0, width: 1 | 2 = 1) => this.chart.addSeries(LineSeries, {
      color, lineWidth: width, priceLineVisible: false, lastValueVisible: pane > 0, crosshairMarkerVisible: false,
      // a far-off average must not squash the candles
      ...(pane === 0 ? { autoscaleInfoProvider: () => null } : {}),
    }, pane)
    const nums = (xs: number[]) => xs.map(value => (Number.isNaN(value) ? null : { value }))
    const closes = (c: Candle[]) => c.map(k => k.c)
    let lines: Line[]
    switch (id) {
      case 'ema50': lines = [{ series: line(C.ema50), values: c => nums(ema(closes(c), 50)) }]; break
      case 'ema200': lines = [{ series: line(C.ema200), values: c => nums(ema(closes(c), 200)) }]; break
      case 'vwap': lines = [{ series: line(C.vwap), values: c => nums(vwap(c)) }]; break
      case 'bollinger': lines = [
        { series: line(alpha(C.band, 0.9)), values: c => nums(bollinger(c).upper) },
        { series: line(alpha(C.band, 0.5)), values: c => nums(bollinger(c).mid) },
        { series: line(alpha(C.band, 0.9)), values: c => nums(bollinger(c).lower) },
      ]; break
      case 'volume': {
        const series = this.chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false })
        series.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } })
        lines = [{ series, values: c => c.map(k => ({ value: k.v, color: alpha(k.c >= k.o ? C.up : C.down, 0.28) })) }]
        break
      }
      case 'rsi': {
        const pane = this.chart.panes().length
        const series = line(C.ema200, pane)
        for (const price of [30, 70]) series.createPriceLine({ price, color: C.line, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' })
        series.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: 15, maxValue: 85 } }), priceFormat: { type: 'price', precision: 1, minMove: 0.1 } })
        lines = [{ series, values: c => nums(rsi(c)) }]
        break
      }
      case 'macd': {
        const pane = this.chart.panes().length
        const hist = this.chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane)
        lines = [
          { series: hist, values: c => macd(c).hist.map(value => (Number.isNaN(value) ? null : { value, color: alpha(value >= 0 ? C.up : C.down, 0.5) })) },
          { series: line(C.ema50, pane), values: c => nums(macd(c).macd) },
          { series: line(C.flame, pane), values: c => nums(macd(c).signal) },
        ]
      }
    }
    this.lines.set(id, lines)
    this.fill(id)
  }

  private fill(id: IndicatorId) {
    for (const l of this.lines.get(id)!) {
      const vs = l.values(this.list)
      l.series.setData(this.list.flatMap((c, i) => (vs[i] ? [{ time: sec(c.t), ...vs[i] }] : [])))
    }
  }

  /** Computed once per data change, then read for every crosshair move. */
  private valuesAt(i: number): Hover['values'] {
    const out: Hover['values'] = {}
    for (const [id, lines] of this.lines) {
      let all = this.cache.get(id)
      if (!all) this.cache.set(id, (all = lines.map(l => l.values(this.list).map(v => v?.value ?? NaN))))
      out[id] = all.map(v => v[i])
    }
    return out
  }

  // ---- drawings and lines

  setMarks(marks: Mark[], selected: string | null, draft: Mark | null = null) {
    this.drawings.set(marks, selected, draft)
  }

  setPriceLines(lines: PriceLine[]) {
    const keep = new Set(lines.map(l => l.id))
    for (const [id, { line }] of this.priceLines) if (!keep.has(id)) {
      this.candles.removePriceLine(line)
      this.priceLines.delete(id)
    }
    for (const l of lines) {
      const key = `${l.price}|${l.title}|${l.color}`
      const opts = { price: l.price, color: l.color, title: l.title, lineWidth: 1 as const, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true }
      const had = this.priceLines.get(l.id)
      if (!had) this.priceLines.set(l.id, { line: this.candles.createPriceLine(opts), key })
      else if (had.key !== key) {
        had.line.applyOptions(opts)
        had.key = key
      }
    }
  }

  // ---- where things are

  /** Bar index for a time. Times past the last candle, or before the first, keep counting in bars. */
  private logicalOf(time: number): number {
    const t = time * 1000
    const n = this.list.length
    const first = this.list[0].t
    const last = this.list[n - 1].t
    if (t >= last) return n - 1 + Math.floor((t - last) / this.barMs)
    if (t <= first) return Math.floor((t - first) / this.barMs)
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.list[mid].t <= t) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  private project(): Project | null {
    if (!this.list.length) return null
    const ts = this.chart.timeScale()
    return {
      x: time => ts.logicalToCoordinate(this.logicalOf(time) as Logical),
      y: price => this.candles.priceToCoordinate(price),
      width: ts.width(),
    }
  }

  private frame() {
    const p = this.project()
    if (p) this.on.frame(p)
  }

  /** Where the pane of an indicator starts, for the legend in it. */
  paneTop(id: IndicatorId): number {
    const pane = this.lines.get(id)?.[0].series.getPane().paneIndex() ?? 0
    // one pixel of separator between panes
    return this.chart.panes().slice(0, pane).reduce((y, p) => y + p.getHeight() + 1, 0)
  }

  /** Height of the candle pane alone, so pins never slide over the RSI. */
  get mainHeight() {
    return this.chart.panes()[0].getHeight()
  }

  /** Where a point is in the window, for the agent's cursor. Null when it is scrolled out of view. */
  clientXY(at: Point): { x: number; y: number } | null {
    const p = this.project()
    const x = p?.x(at.time) ?? null
    const y = p?.y(at.price) ?? null
    if (!p || x === null || y === null || x < 0 || x > p.width || y < 0 || y > this.mainHeight) return null
    const r = this.box.getBoundingClientRect()
    return { x: r.left + x, y: r.top + y }
  }

  // The library drops a second click that comes within half a second of the first, which is exactly
  // how people draw a short line, so clicks are told apart from drags here instead.
  private press: { x: number; y: number } | null = null
  private pressed = (e: PointerEvent) => {
    this.press = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
  }
  private released = (e: PointerEvent) => {
    const from = this.press
    this.press = null
    if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) return
    const r = this.box.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const at = this.pointAt(x, y)
    if (at) this.on.click(at, this.drawings.hitTest(x, y)?.externalId ?? null)
  }

  /** The candle and price under a spot on the candle pane. Null on the axes and the other panes. */
  private pointAt(x: number, y: number): Point | null {
    const ts = this.chart.timeScale()
    if (!this.list.length || x < 0 || x > ts.width() || y < 0 || y > this.mainHeight) return null
    const logical = ts.coordinateToLogical(x)
    const price = this.candles.coordinateToPrice(y)
    if (logical === null || price === null) return null
    const i = Math.round(logical)
    const n = this.list.length
    const t = this.list[i]?.t ?? (i < 0 ? this.list[0].t + i * this.barMs : this.list[n - 1].t + (i - n + 1) * this.barMs)
    return { time: Math.floor(t / 1000), price: +price.toPrecision(7) }
  }

  // ---- hover and clock

  private hovering = false

  private moved(p: MouseEventParams) {
    const i = p.logical === undefined ? -1 : Math.round(p.logical)
    const c = p.point ? this.list[i] : undefined
    this.hovering = !!c
    if (c) this.on.hover({ candle: c, prev: this.list[i - 1], values: this.valuesAt(i) })
    else this.hoverLast()
    this.on.move(p.point && (p.paneIndex ?? 0) === 0 ? this.pointAt(p.point.x, p.point.y) : null)
  }

  private hoverLast() {
    const i = this.list.length - 1
    if (i >= 0) this.on.hover({ candle: this.list[i], prev: this.list[i - 1], values: this.valuesAt(i) })
  }

  private clockTick() {
    const c = this.list.at(-1)
    if (c) this.countdown.set(clock(c.t + this.barMs - Date.now()), c.c, c.c >= c.o)
  }
}

const bar = (c: Candle) => ({ time: sec(c.t), open: c.o, high: c.h, low: c.l, close: c.c })
