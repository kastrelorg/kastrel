'use client'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { INTERVAL_MS, chartMarkers, type Candle } from '@kastrel/market'
import { liquidationPrice } from '@kastrel/paper-engine'
import { access, account, say } from '../lib/account.ts'
import { approval, greet, stopRead } from '../lib/agent.ts'
import { addAlert, alerts } from '../lib/alerts.ts'
import { drop, dragText } from '../lib/chart-orders.ts'
import type { Project } from '../lib/chart/drawings.ts'
import { GROUPS, INDICATORS, PERCENT, type IndicatorId } from '../lib/chart/indicators.ts'
import { Stage, type Hover, type PriceLine } from '../lib/chart/stage.ts'
import { C } from '../lib/chart/theme.ts'
import { compact, decimalsOf, num, price, signedPct } from '../lib/format.ts'
import { chartSettled, opened } from '../lib/intro.ts'
import { calendar, INTERVALS, watchCandles, type CandleFeed } from '../lib/live.ts'
import { addMark, board, checkNotes, clearAll, openNote, removeItem, selected, visible, type Mark } from '../lib/marks.ts'
import type { Point } from '../lib/read-chart.ts'
import { useSignal } from '../lib/signal.ts'
import { indicators, keyOf, marketId, now, showMarks, showNews, tool as toolSignal, view, type Tool } from '../lib/view.ts'
import { keysOpen } from './Hotkeys.tsx'
import { Icon } from './icons.tsx'
import { placeNotes, NoteLayer } from './NoteLayer.tsx'
import { NewsLayer, placeNews } from './NewsLayer.tsx'


const TOOLS: { id: Tool; name: string; icon: React.ReactNode; hint: string }[] = [
  { id: 'cursor', name: 'Select', icon: Icon.cursor, hint: '' },
  { id: 'trendline', name: 'Trend line', icon: Icon.trend, hint: 'Click where the line starts, then where it ends.' },
  { id: 'level', name: 'Horizontal line', icon: Icon.level, hint: 'Click the price to mark.' },
  { id: 'zone', name: 'Zone', icon: Icon.zone, hint: 'Click one corner of the zone, then the other.' },
  { id: 'fib', name: 'Fib retracement', icon: Icon.fib, hint: 'Click where the move starts, then where it ends.' },
  { id: 'note', name: 'Note', icon: Icon.note, hint: 'Click the candle your note is about.' },
  { id: 'alert', name: 'Price alert', icon: Icon.bell, hint: 'Click the price you want to hear about.' },
]
const label = (i: string) => i.replace('d', 'D')

export function ChartPane() {
  const v = useSignal(view)
  const key = keyOf(v)
  const market = marketId(v.coin)
  const on = useSignal(indicators)
  const news = useSignal(showNews)
  const marksOn = useSignal(showMarks)
  const b = useSignal(board)
  const sel = useSignal(selected)
  const cal = useSignal(calendar)
  const s = useSignal(account)
  const plan = useSignal(approval)
  const ready = useSignal(access)
  const inside = useSignal(opened)

  const box = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const legend = useRef<HTMLDivElement>(null)
  const tool = useSignal(toolSignal)
  const waiting = useSignal(alerts)
  const [fold, setFold] = useState<boolean | null>(null)
  const [composer, setComposer] = useState<Point | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [firstCandle, setFirstCandle] = useState(0)
  const draft = useRef<{ from: Point; to: Point } | null>(null)
  const toolRef = useRef<Tool>(tool)
  toolRef.current = tool

  const marks = useMemo(() => (marksOn ? b.marks.filter(m => visible(m, market, v.interval)) : []), [b.marks, marksOn, market, v.interval])
  const notes = useMemo(() => (marksOn ? b.notes.filter(n => visible(n, market, v.interval)) : []), [b.notes, marksOn, market, v.interval])
  const markers = useMemo(
    () => (news && firstCandle ? chartMarkers(cal.events, firstCandle, INTERVAL_MS[v.interval], Date.now()) : []),
    [news, cal.events, firstCandle, v.interval],
  )
  const marksRef = useRef<Mark[]>(marks)
  marksRef.current = marks

  const lastFrame = useRef<Project | null>(null)
  const place = useCallback((p?: Project) => {
    if (p) lastFrame.current = p
    if (!lastFrame.current || !layer.current || !stage.current) return
    const h = stage.current.mainHeight
    if (legend.current && legend.current.dataset.h !== `${h}`) {
      legend.current.dataset.h = `${h}`
      legend.current.style.setProperty('--h', `${h}px`)
    }
    placeNotes(layer.current, lastFrame.current, h)
    placeNews(layer.current, lastFrame.current, h)
    for (const el of layer.current.parentElement!.querySelectorAll<HTMLElement>('[data-own]')) el.style.transform = `translate3d(0,${stage.current.paneTop(el.dataset.own as IndicatorId)}px,0)`
  }, [])

  const drawDraft = useCallback(() => {
    const d = draft.current
    const t = toolRef.current
    const m: Mark | null = d && (t === 'trendline' || t === 'zone' || t === 'fib')
      ? { id: 'draft', by: 'user', market: '', interval: '', kind: t, points: [d.from, d.to], label: '', tone: 'neutral', basis: 'manual', createdAt: 0 } : null
    stage.current?.setMarks(marksRef.current, selected.get(), m)
  }, [])

  // a tool picked here, by a key or by nothing at all starts clean
  useEffect(() => {
    draft.current = null
    setComposer(null)
    drawDraft()
    if (stage.current) stage.current.canDrag = tool === 'cursor'
  }, [tool, drawDraft, key])

  // one chart and one candle feed per market and interval
  useEffect(() => {
    const el = box.current!
    const barMs = INTERVAL_MS[v.interval]
    let list: Candle[] = []
    let feed: CandleFeed | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastBar = 0
    setState('loading')
    setFirstCandle(0)
    stopRead()

    const st = new Stage(el, decimalsOf(market), barMs, {
      hover: h => writeLegend(legend.current, market, h),
      frame: place,
      dragging: dragText,
      dropped: drop,
      needOlder: () => void feed?.older().then(more => !more && st.noOlder()),
      move(p) {
        if (!p || !draft.current) return
        draft.current.to = p
        drawDraft()
      },
      click(p, hit) {
        const t = toolRef.current
        if (t === 'cursor') {
          selected.set(hit)
          if (!hit) openNote.set(null)
          return
        }
        if (t === 'note') return setComposer(p)
        if (t === 'alert') {
          const r = addAlert({ market, price: +p.price.toFixed(decimalsOf(market)), by: 'user' })
          say(r.ok ? `Alert set at ${price(market, r.alert.price)}. It rings while Kastrel is open.` : r.why, r.ok ? 'plain' : 'bad')
          return toolSignal.set('cursor')
        }
        if (t === 'level') addMark('user', market, v.interval, { kind: 'level', points: [p], label: '', tone: 'neutral', basis: 'manual' })
        else if (!draft.current) {
          draft.current = { from: p, to: p }
          return
        } else addMark('user', market, v.interval, { kind: t, points: [draft.current.from, p], label: '', tone: 'neutral', basis: 'manual' })
        draft.current = null
        toolSignal.set('cursor')
      },
    })
    stage.current = now.stage = st
    st.setIndicators(indicators.get())

    const closedBars = () => list.filter(c => c.t + barMs <= Date.now())
    const flush = () => {
      timer = undefined
      st.updateLast(list)
      const t = list.at(-1)!.t
      if (t !== lastBar) {
        lastBar = t
        checkNotes(market, v.interval, closedBars().slice(-3), barMs)
      }
    }
    feed = watchCandles(v.coin, v.interval, {
      all(c) {
        list = c
        now.candles = c
        now.key = key
        st.setCandles(c)
        lastBar = c.at(-1)?.t ?? 0
        setFirstCandle(c[0]?.t ?? 0)
        setState(c.length ? 'ready' : 'failed')
        chartSettled.set(true)
        checkNotes(market, v.interval, closedBars(), barMs)
      },
      last() {
        // several updates a second arrive in a busy market; four repaints are enough to look live
        timer ??= setTimeout(flush, 250)
      },
      error(e) {
        console.error(e)
        if (list.length) return
        setState('failed')
        chartSettled.set(true)
      },
    })
    return () => {
      clearTimeout(timer)
      feed?.stop()
      st.destroy()
      if (now.stage === st) Object.assign(now, { stage: null, candles: [], key: '' })
      stage.current = null
      draft.current = null
      lastFrame.current = null
      selected.set(null)
    }
  }, [key, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  const overlays = INDICATORS.filter(i => i.pane === 'main' && on.includes(i.id))
  // a few names help, a dozen would cover the candles: those start folded
  const slim = overlays.length > 3 && (fold ?? overlays.length > 6)
  useEffect(() => stage.current?.setIndicators(on), [on, slim])
  useEffect(drawDraft, [marks, sel, drawDraft, key])
  // pins that just appeared need a position before the next frame of the chart
  useLayoutEffect(() => place(), [notes, markers, composer, place, state, on])

  useEffect(() => {
    if (inside && state === 'ready' && ready === 'ready') greet()
  }, [inside, state, ready])

  // what is open in this market, drawn on it
  const lines = useMemo(() => {
    const out: PriceLine[] = []
    for (const p of s.positions.filter(p => p.market === market).slice(-3)) {
      out.push({ id: `e:${p.id}`, price: p.entry, color: C.ink, title: `${p.side === 'long' ? 'Long' : 'Short'} ${num(p.leverage, 0)}x`, drag: true })
      if (p.stopLoss !== undefined) out.push({ id: `s:${p.id}`, price: +p.stopLoss.toPrecision(7), color: C.down, title: p.trail === undefined ? 'Stop' : 'Trailing stop', dashed: true, drag: true })
      if (p.takeProfit !== undefined) out.push({ id: `t:${p.id}`, price: p.takeProfit, color: C.up, title: 'Target', dashed: true, drag: true })
      const liq = liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)
      if (liq > 0) out.push({ id: `l:${p.id}`, price: +liq.toPrecision(7), color: C.warn, title: 'Liq.', dashed: true })
    }
    for (const o of s.orders.filter(o => o.market === market).slice(-5)) out.push({ id: `o:${o.id}`, price: o.trigger, color: C.mute, title: `${o.kind === 'limit' ? 'Limit' : 'Stop'} ${o.side}`, dashed: true, drag: true })
    for (const a of waiting.filter(a => a.market === market && !a.firedAt).slice(0, 8)) out.push({ id: `a:${a.id}`, price: a.price, color: C.faint, title: 'Alert', dashed: true, drag: true })
    const o = plan?.order
    if (o?.market === market) {
      if (o.price !== undefined) out.push({ id: 'plan-e', price: o.price, color: C.ink, title: 'Plan entry', dashed: true })
      out.push({ id: 'plan-s', price: o.stop_loss, color: C.down, title: 'Plan stop', dashed: true })
      if (o.take_profit !== undefined) out.push({ id: 'plan-t', price: o.take_profit, color: C.up, title: 'Plan target', dashed: true })
    }
    return out
  }, [s.positions, s.orders, waiting, plan, market])
  useEffect(() => stage.current?.setPriceLines(lines), [lines, key, attempt])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        toolSignal.set('cursor')
        openNote.set(null)
        selected.set(null)
      } else if ((e.target as HTMLElement).closest('input, textarea')) return
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.get()) removeItem(selected.get()!)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const pane = useRef<HTMLElement>(null)
  const hint = TOOLS.find(t => t.id === tool)!.hint

  return (
    <section className="panel chart" aria-label={`${market} chart`} ref={pane}>
      <div className="chart-bar">
        <div className="ivs" role="group" aria-label="Interval">
          {INTERVALS.map(i => <button key={i} aria-pressed={i === v.interval} onClick={() => view.update(x => ({ ...x, interval: i }))}>{label(i)}</button>)}
        </div>
        <i className="sep" />
        <IndicatorMenu on={on} />
        <button className="bar-btn" aria-pressed={news} title="Economic releases on the time axis" onClick={() => showNews.set(!news)}>{Icon.globe}<span>News</span></button>
        <i className="grow" />
        <Utc />
        <button className="bar-btn keys-btn" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onClick={() => keysOpen.set(true)}>{Icon.keys}</button>
        <button className="bar-btn" title="Reset the view" aria-label="Reset the view" onClick={() => stage.current?.reset()}>{Icon.reset}</button>
        <button className="bar-btn" title="Full screen" aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : pane.current?.requestFullscreen())}>{Icon.full}</button>
      </div>

      <div className="rail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
        {TOOLS.map(t => <button key={t.id} title={t.name} aria-label={t.name} aria-pressed={tool === t.id} onClick={() => toolSignal.set(t.id)}>{t.icon}</button>)}
        <i className="sep" />
        <button title={marksOn ? 'Hide drawings and notes' : 'Show drawings and notes'} aria-label="Show drawings and notes" aria-pressed={!marksOn} onClick={() => showMarks.set(!marksOn)}>{marksOn ? Icon.eye : Icon.eyeOff}</button>
        <RemoveButton market={market} sel={sel} count={marks.length + notes.length} />
      </div>

      <div className={`canvas ${tool === 'cursor' ? '' : 'drawing'}`} data-agent-target="chart">
        <div className="lwc" ref={box} />
        <div className="legend" ref={legend}>
          <div className="lg-main"><b>{v.coin}</b><span className="lg-sub">Perp · {label(v.interval)} · Hyperliquid</span><span className="lg-ohlc num" data-ohlc>{['O', 'H', 'L', 'C'].map(k => <i key={k}>{k}<span /></i>)}<em><span /></em></span></div>
          {overlays.length > 3 && <button className="lg-fold" aria-expanded={!slim} onClick={() => setFold(!slim)}>{Icon.fold}{overlays.length} indicators</button>}
          {!slim && <div className="lg-rows">{overlays.map(i => <LegendRow key={i.id} i={i} />)}</div>}
          {INDICATORS.filter(i => i.pane === 'own' && on.includes(i.id)).map(i => <LegendRow key={i.id} i={i} />)}
        </div>
        <div className="layer" ref={layer}>
          <NewsLayer markers={markers} onPlace={place} />
          <NoteLayer notes={notes} market={market} interval={v.interval} composer={composer} onPlace={place}
            onDone={() => { setComposer(null); toolSignal.set('cursor') }} />
        </div>
        {hint && !composer && <div className="hint-pill">{hint} <kbd>Esc</kbd> to stop.</div>}
        {state === 'loading' && <div className="cover"><span className="loader">Loading candles</span></div>}
        {state === 'failed' && <div className="cover"><p>The candles did not load from Hyperliquid.</p><button className="btn" onClick={() => setAttempt(a => a + 1)}>Try again</button></div>}
      </div>
    </section>
  )
}

/** An indicator with a pane of its own is named there, not over the candles. */
function LegendRow({ i }: { i: (typeof INDICATORS)[number] }) {
  return (
    <div className={`lg-row ${i.pane}`} data-own={i.pane === 'own' ? i.id : undefined}>
      <span>{i.name}</span><span className="num" data-ind={i.id} style={{ color: i.color }} />
      <button aria-label={`Remove ${i.name}`} onClick={() => indicators.update(on => on.filter(x => x !== i.id))}>{Icon.close}</button>
    </div>
  )
}

/** Written straight to the DOM: the crosshair moves too often to send it through React. */
function writeLegend(el: HTMLElement | null, market: string, h: Hover) {
  if (!el) return
  const { candle: c, prev } = h
  const px = (x: number) => price(market, x)
  const move = prev ? c.c / prev.c - 1 : c.c / c.o - 1
  const ohlc = el.querySelector<HTMLElement>('[data-ohlc]')!
  ohlc.classList.toggle('up', c.c >= c.o)
  ohlc.classList.toggle('down', c.c < c.o)
  const parts = [px(c.o), px(c.h), px(c.l), px(c.c), signedPct(move)]
  ohlc.querySelectorAll('span').forEach((s, i) => write(s, parts[i]))
  for (const s of el.querySelectorAll<HTMLElement>('[data-ind]')) {
    const id = s.dataset.ind as IndicatorId
    const xs = h.values[id]
    write(s, !xs ? '' : xs.map(x => (Number.isNaN(x) ? 'n/a' : id === 'volume' ? compact(x) : id === 'fib' ? `${Math.round(x * 100)}% given back` : PERCENT.includes(id) ? num(x, 1) : px(x))).join('  '))
  }
}

/** The same text again would still cost a layout and a repaint. */
function write(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}

function IndicatorMenu({ on }: { on: IndicatorId[] }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current) ref.current.open = false
    }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', esc)
    }
  }, [])
  return (
    <details className="menu" ref={ref}>
      <summary className="bar-btn">{Icon.chart}<span>Indicators</span>{on.length > 0 && <small>{on.length}</small>}</summary>
      <div className="menu-list">
        {GROUPS.map(g => (
          <div key={g} role="group" aria-label={g}>
            <p>{g}</p>
            {INDICATORS.filter(i => i.group === g).map(i => {
              const active = on.includes(i.id)
              return (
                <button key={i.id} role="menuitemcheckbox" aria-checked={active} onClick={() => indicators.set(active ? on.filter(x => x !== i.id) : [...on, i.id])}>
                  <i style={{ background: i.color }} /><span>{i.name}<small>{i.hint}</small></span><b>{active && Icon.check}</b>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </details>
  )
}

/** Removes what is selected; with nothing selected it clears the market, and asks first. */
function RemoveButton({ market, sel, count }: { market: string; sel: string | null; count: number }) {
  const [sure, setSure] = useState(false)
  useEffect(() => {
    if (!sure) return
    const t = setTimeout(() => setSure(false), 3000)
    return () => clearTimeout(t)
  }, [sure])
  const click = () => {
    if (sel) return removeItem(sel)
    if (!sure) return setSure(true)
    clearAll(market)
    setSure(false)
  }
  const name = sel ? 'Remove the selected drawing' : sure ? `Remove all ${count}` : 'Remove drawings and notes'
  return (
    <button className={sure ? 'sure' : ''} title={name} aria-label={name} disabled={!sel && !count} onClick={click}>
      {Icon.trash}{sure && <em>Click again to remove all {count}</em>}
    </button>
  )
}

function Utc() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const tick = () => { if (ref.current) ref.current.textContent = `${new Date().toISOString().slice(11, 19)} UTC` }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [])
  return <span className="utc num" ref={ref} />
}
