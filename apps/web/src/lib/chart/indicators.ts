import { C } from './theme.ts'

/** Everything the Indicators menu offers, in the order it is listed. Hints are for someone new to it. */
export const INDICATORS = [
  { id: 'ema20', name: 'EMA 20', color: C.ema20, pane: 'main', group: 'Trend', hint: 'The short trend, close to price.' },
  { id: 'ema50', name: 'EMA 50', color: C.ema50, pane: 'main', group: 'Trend', hint: 'The middle trend.' },
  { id: 'ema200', name: 'EMA 200', color: C.ema200, pane: 'main', group: 'Trend', hint: 'The big trend. Above it is up.' },
  { id: 'supertrend', name: 'Supertrend 10, 3', color: C.up, pane: 'main', group: 'Trend', hint: 'Follows price, flips with the trend.' },
  { id: 'ichimoku', name: 'Ichimoku cloud', color: C.conversion, pane: 'main', group: 'Trend', hint: 'Above the cloud is strong.' },
  { id: 'fib', name: 'Auto Fib', color: C.fib, pane: 'main', group: 'Levels', hint: 'How far the last move pulled back.' },
  { id: 'pivots', name: 'Pivot points', color: C.fib, pane: 'main', group: 'Levels', hint: 'From yesterday. On 1D, from last week.' },
  { id: 'prev', name: 'Previous high, low', color: C.prev, pane: 'main', group: 'Levels', hint: 'Of yesterday. On 1D, of last week.' },
  { id: 'vwap', name: 'VWAP, daily', color: C.vwap, pane: 'main', group: 'Levels', hint: "Today's average price, by volume." },
  { id: 'bollinger', name: 'Bollinger 20, 2', color: C.band, pane: 'main', group: 'Volatility and volume', hint: 'Widens when price gets wild.' },
  { id: 'volume', name: 'Volume', color: C.mute, pane: 'main', group: 'Volatility and volume', hint: 'How much was traded.' },
  { id: 'atr', name: 'ATR 14', color: C.base, pane: 'own', group: 'Volatility and volume', hint: 'The size of an average candle.' },
  { id: 'rsi', name: 'RSI 14', color: C.ema50, pane: 'own', group: 'Momentum', hint: 'Over 70 is hot, under 30 is cold.' },
  { id: 'macd', name: 'MACD 12, 26, 9', color: C.ema50, pane: 'own', group: 'Momentum', hint: 'Shows momentum turning.' },
  { id: 'stoch', name: 'Stochastic 14, 3, 3', color: C.ema20, pane: 'own', group: 'Momentum', hint: 'Where price sits in its recent range.' },
  { id: 'adx', name: 'ADX 14', color: C.ema50, pane: 'own', group: 'Momentum', hint: 'Over 20 it trends, under it drifts.' },
] as const

export type IndicatorId = (typeof INDICATORS)[number]['id']
export const GROUPS = [...new Set(INDICATORS.map(i => i.group))]
export const isIndicator = (x: string): x is IndicatorId => INDICATORS.some(i => i.id === x)
/** the ones read on a 0 to 100 scale, not in price */
export const PERCENT: IndicatorId[] = ['rsi', 'stoch', 'adx']
