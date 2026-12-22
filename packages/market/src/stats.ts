/*
 * The numbers a trader checks before a trade: what traded, what is open, who pays funding, and which
 * side the big accounts are on. Pure, so the stats page and the tests read the same maths.
 */

export interface MarketRow {
  coin: string
  mark: number
  /** the price 24 hours ago */
  prevDay: number
  /** USD traded in the last 24 hours */
  dayVolume: number
  /** USD held open, at the mark */
  openInterest: number
  /** hourly rate; above zero, longs pay shorts */
  funding: number
  maxLeverage: number
}

export const HOURS_A_YEAR = 24 * 365
export const yearly = (hourly: number) => hourly * HOURS_A_YEAR
export const change = (r: Pick<MarketRow, 'mark' | 'prevDay'>): number | null => (r.prevDay > 0 && r.mark > 0 ? r.mark / r.prevDay - 1 : null)

export interface Totals { volume: number; openInterest: number; markets: number; traded: number; funding: number }

/** Funding is weighted by open interest, so a quiet coin at an extreme rate does not set the mood. */
export function totals(rows: MarketRow[]): Totals {
  let volume = 0, openInterest = 0, weighted = 0, traded = 0
  for (const r of rows) {
    volume += r.dayVolume
    openInterest += r.openInterest
    weighted += r.funding * r.openInterest
    if (r.dayVolume > 0) traded++
  }
  return { volume, openInterest, markets: rows.length, traded, funding: openInterest > 0 ? weighted / openInterest : 0 }
}

export type Moved = MarketRow & { change: number }

/** The biggest moves over 24 hours. Thin markets jump on nothing, so they need some volume to count. */
export function movers(rows: MarketRow[], minVolume: number, n = 5): { up: Moved[]; down: Moved[] } {
  const moved = rows.flatMap(r => {
    const c = change(r)
    return c === null || r.dayVolume < minVolume ? [] : [{ ...r, change: c }]
  }).sort((a, b) => b.change - a.change)
  return { up: moved.filter(r => r.change > 0).slice(0, n), down: moved.filter(r => r.change < 0).reverse().slice(0, n) }
}

/** Where one side pays the most to stay in. Needs open interest, or a tiny market tops the list. */
export function fundingExtremes(rows: MarketRow[], minOpenInterest: number, n = 5): { longsPay: MarketRow[]; shortsPay: MarketRow[] } {
  const held = rows.filter(r => r.openInterest >= minOpenInterest).sort((a, b) => b.funding - a.funding)
  return { longsPay: held.filter(r => r.funding > 0).slice(0, n), shortsPay: held.filter(r => r.funding < 0).reverse().slice(0, n) }
}

// ---- funding elsewhere

export type Venue = 'hyperliquid' | 'binance' | 'bybit'
const VENUE_NAMES: Record<string, Venue> = { HlPerp: 'hyperliquid', BinPerp: 'binance', BybitPerp: 'bybit' }
export type RawPredicted = [string, [string, { fundingRate: string; fundingIntervalHours?: number } | null][]][]

/** Hyperliquid quotes the next funding on Binance and Bybit too, each per its own interval. All of it becomes hourly here. */
export function parsePredictedFundings(raw: RawPredicted): Map<string, Partial<Record<Venue, number>>> {
  if (!Array.isArray(raw)) throw new Error('predictedFundings: not a list')
  const out = new Map<string, Partial<Record<Venue, number>>>()
  for (const [coin, venues] of raw) {
    const rates: Partial<Record<Venue, number>> = {}
    for (const [name, v] of venues) {
      const venue = VENUE_NAMES[name]
      // a venue that does not list the coin sends null: it has no rate, which is not a rate of zero
      if (!venue || !v) continue
      rates[venue] = +v.fundingRate / (v.fundingIntervalHours ?? 1)
    }
    out.set(coin, rates)
  }
  return out
}

// ---- who is long, who is short

export interface LeaderRow { address: string; accountValue: number; monthVolume: number }
export interface Holding { coin: string; /** signed, in coins */ size: number; /** USD */ value: number; pnl: number; leverage: number; /** null when it cannot be liquidated at any price */ liquidation: number | null }

type RawLeader = { ethAddress: string; accountValue: string; windowPerformances: [string, { vlm: string }][] }

export function parseLeaderboard(raw: unknown): LeaderRow[] {
  const rows = (raw as { leaderboardRows?: RawLeader[] } | null)?.leaderboardRows
  if (!Array.isArray(rows)) throw new Error('leaderboard: no rows')
  return rows.map(r => ({
    address: r.ethAddress.toLowerCase(),
    accountValue: +r.accountValue,
    monthVolume: +(Object.fromEntries(r.windowPerformances).month?.vlm ?? 0),
  }))
}

/** The biggest accounts that still trade. The very largest are bridges and treasuries that never do. */
export function pickTraders(rows: LeaderRow[], n: number, skip: ReadonlySet<string>): LeaderRow[] {
  return rows
    .filter(r => r.monthVolume > 0 && Number.isFinite(r.accountValue) && !skip.has(r.address))
    .sort((a, b) => b.accountValue - a.accountValue)
    .slice(0, n)
}

export interface SideTotals { size: number; accounts: number; pnl: number; leverage: number }
/** USD that is liquidated once price has moved `from` to `to` away from the mark, as fractions. Longs sit below, shorts above. */
export interface LiqBand { from: number; to: number; long: number; short: number }
export interface CoinCrowd { coin: string; long: SideTotals; short: SideTotals; /** nearest first */ liquidations: LiqBand[] }
export interface Crowd { long: SideTotals; short: SideTotals; holders: number; coins: CoinCrowd[] }

/** Edges in fractions of price. Past half the price, a liquidation says little about today. */
export const LIQ_EDGES = [0, 0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5]

/** An account's own numbers give the mark: value over size. A position past its price is already being closed. */
function addLiquidation(bands: LiqBand[], h: Holding) {
  if (h.liquidation === null || !(h.liquidation > 0)) return
  const mark = Math.abs(h.value / h.size)
  const away = h.size > 0 ? 1 - h.liquidation / mark : h.liquidation / mark - 1
  const band = bands.find(b => away > b.from && away <= b.to)
  if (band) band[h.size > 0 ? 'long' : 'short'] += Math.abs(h.value)
}

const blank = () => ({ size: 0, accounts: 0, pnl: 0, levSum: 0 })
type Sum = ReturnType<typeof blank>
const done = (s: Sum): SideTotals => ({ size: s.size, accounts: s.accounts, pnl: s.pnl, leverage: s.size > 0 ? s.levSum / s.size : 0 })

/**
 * Long and short size per coin, summed over accounts. Overall, an account counts on each side it holds
 * anything on, so one account can be both. Leverage is weighted by size.
 */
export function crowd(accounts: Holding[][]): Crowd {
  const coins = new Map<string, { long: Sum; short: Sum; bands: LiqBand[] }>()
  const all = { long: blank(), short: blank() }
  let holders = 0
  for (const held of accounts) {
    const live = held.filter(h => h.size !== 0)
    if (live.length) holders++
    const sides = new Set<'long' | 'short'>()
    for (const h of live) {
      const side = h.size > 0 ? 'long' : 'short'
      const value = Math.abs(h.value)
      sides.add(side)
      let c = coins.get(h.coin)
      if (!c) coins.set(h.coin, (c = { long: blank(), short: blank(), bands: LIQ_EDGES.slice(1).map((to, i) => ({ from: LIQ_EDGES[i], to, long: 0, short: 0 })) }))
      for (const s of [c[side], all[side]]) {
        s.size += value
        s.pnl += h.pnl
        s.levSum += value * h.leverage
      }
      c[side].accounts++
      addLiquidation(c.bands, h)
    }
    for (const side of sides) all[side].accounts++
  }
  return {
    long: done(all.long),
    short: done(all.short),
    holders,
    coins: [...coins].map(([coin, c]) => ({ coin, long: done(c.long), short: done(c.short), liquidations: c.bands })).sort((a, b) => b.long.size + b.short.size - (a.long.size + a.short.size)),
  }
}
