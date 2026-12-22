import type { Candle, Interval } from '@kastrel/market'
import { BIG_CAPS } from '@kastrel/paper-engine'
import { isIndicator, type IndicatorId } from './chart/indicators.ts'
import type { Stage } from './chart/stage.ts'
import { INTERVALS, isCoin, type Coin } from './live.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'

/** What the user is looking at. The agent reads the same view, so it never talks about another chart. */
export const view = signal<{ coin: Coin; interval: Interval }>({ coin: 'BTC', interval: '15m' })
export const indicators = signal<IndicatorId[]>(['ema50', 'ema200', 'volume'])
export const showNews = signal(true)
export const showMarks = signal(true)

export type Tool = 'cursor' | 'trendline' | 'level' | 'zone' | 'fib' | 'note' | 'alert'
export const tool = signal<Tool>('cursor')
export type BottomTab = 'positions' | 'orders' | 'alerts' | 'history' | 'journal'
export const bottomTab = signal<BottomTab>('positions')

/** The live chart and its candles. Not signals: they change many times a second. */
export const now: { stage: Stage | null; candles: Candle[]; key: string } = { stage: null, candles: [], key: '' }
export const keyOf = (v: { coin: string; interval: string }) => `${v.coin}:${v.interval}`
export const marketId = (coin: Coin) => BIG_CAPS[coin].id

/** The order ticket. The agent types into the same fields the user does. */
export interface TicketForm { side: 'long' | 'short'; type: 'market' | 'limit' | 'stop'; margin: string; leverage: string; price: string; tp: string; sl: string }
export const ticket = signal<TicketForm>({ side: 'long', type: 'market', margin: '500', leverage: '10', price: '', tp: '', sl: '' })

const KEY = 'kastrel.view.v1'

export function loadView() {
  try {
    const s = JSON.parse(saved(KEY) ?? '{}') as { coin?: string; interval?: string; indicators?: string[]; news?: boolean }
    if (isCoin(s.coin) && INTERVALS.includes(s.interval as never)) view.set({ coin: s.coin, interval: s.interval as Interval })
    if (s.indicators) indicators.set(s.indicators.filter(isIndicator))
    if (s.news !== undefined) showNews.set(s.news)
    // a link such as /app?coin=ETH wins over the last visit, once: a reload keeps what was picked since
    const asked = new URLSearchParams(location.search).get('coin')?.toUpperCase()
    if (isCoin(asked)) view.update(v => ({ ...v, coin: asked }))
    if (asked) history.replaceState(history.state, '', location.pathname)
  } catch (e) {
    // a broken preference is not worth stopping for: the defaults are fine
    console.warn('view settings ignored', e)
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...view.get(), indicators: indicators.get(), news: showNews.get() }))
    } catch (e) {
      console.warn('view settings not saved', e)
    }
  }
  for (const s of [view, indicators, showNews]) s.subscribe(save)
}
