/** Decimals Hyperliquid quotes each coin with. */
const DECIMALS: Record<string, number> = { BTC: 0, ETH: 1, SOL: 2, HYPE: 3 }

export const coinOf = (market: string) => market.replace(/-PERP$/, '')
export const decimalsOf = (market: string) => DECIMALS[coinOf(market)] ?? 4

const cache = new Map<string, Intl.NumberFormat>()
function nf(min: number, max = min, extra?: Intl.NumberFormatOptions) {
  const key = `${min}:${max}:${extra ? JSON.stringify(extra) : ''}`
  let f = cache.get(key)
  if (!f) cache.set(key, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max, ...extra })))
  return f
}

export const price = (market: string, x: number) => nf(decimalsOf(market)).format(x)
/** For coins we have no fixed decimals for: five significant digits. */
export const anyPrice = (x: number) => nf(0, 20, { maximumSignificantDigits: 5 }).format(x)
export const num = (x: number, d = 2) => nf(d).format(x)
export const compact = (x: number) => nf(0, 2, { notation: 'compact' }).format(x)

const minus = '\u2212'
const short = new Intl.NumberFormat('en-US', { notation: 'compact' })
export const usd = (x: number, d = 2) => `${x < 0 ? minus : ''}$${nf(d).format(Math.abs(x))}`
export const usdCompact = (x: number) => `${x < 0 ? minus : ''}$${compact(Math.abs(x))}`
export const signedUsd = (x: number) => `${x > 0 ? '+' : ''}${usd(x)}`
export const signedUsdCompact = (x: number) => `${x > 0 ? '+' : ''}${usdCompact(x)}`
/** Two or three digits, for places too small for more. */
export const signedUsdShort = (x: number) => `${x > 0 ? '+' : x < 0 ? minus : ''}$${short.format(Math.abs(x))}`
export const pct = (x: number, d = 2) => `${x < 0 ? minus : ''}${nf(d).format(Math.abs(x) * 100)}%`
export const signedPct = (x: number, d = 2) => `${x > 0 ? '+' : ''}${pct(x, d)}`

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const p = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return h ? `${h}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`
}

const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const when = (ms: number) => utc.format(ms).replace(',', '')

export const REASONS: Record<string, string> = {
  stale_price: 'The price feed is behind. Try again in a moment.',
  price_divergence: 'Mid and mark are too far apart right now, so trading is paused.',
  rate_limited: 'Six opens a minute is the limit. Wait a little.',
  daily_action_cap: 'You have reached the daily action limit.',
  cooldown: 'Wait five seconds after closing before you reopen this market.',
  too_many_positions: 'Twenty open positions is the limit.',
  leverage_out_of_range: 'Leverage must be between 1x and 2000x.',
  bad_margin: 'Enter a margin above zero.',
  bad_order: 'Enter a price and a margin above zero.',
  below_min_notional: 'The position must be worth at least $10.',
  above_tier_notional: 'This is over the size limit for that leverage. Lower the margin or the leverage.',
  insufficient_balance: 'Not enough free balance for this margin and fee.',
  insufficient_depth: 'The visible order book is too thin for this size.',
  bad_take_profit: 'The target is on the wrong side of the entry price.',
  bad_stop_loss: 'The stop is on the wrong side of the entry price.',
  stop_beyond_liquidation: 'The stop sits past the liquidation price, so it would never fire.',
  season_out: 'This practice run crossed a loss line. Start over on the Season page.',
  market_halted: 'This market is paused.',
  bad_trail: 'A trailing stop needs a distance between 0.05% and 50%.',
  bad_fraction: 'Choose how much to close, up to 100%.',
  unknown_order: 'That order is already gone.',
  unknown_position: 'That position is already closed.',
  no_price: 'No live price yet. Try again in a moment.',
  other_tab: 'Trading is open in another tab. Use that one, or close it.',
  kill_switch: 'The agent is stopped.',
}
export const reasonText = (code: string) => REASONS[code] ?? `Refused: ${code.replaceAll('_', ' ')}.`
