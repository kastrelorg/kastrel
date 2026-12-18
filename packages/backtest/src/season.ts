import {
  allocate, applyReferrals, breaches, clusters, DEFAULT_RULES, mirroredPairs, missing, qualifies, scoreSeason, worstDailyLoss,
  type Breach, type Missing, type OpenRecord, type SeasonRules, type SeasonStats,
} from '@kestrel/campaign'
import { INTERVAL_MS, type Candle, type Structure } from '@kestrel/market'
import {
  DEFAULT_GUARDS, liquidationPrice, newVenue, onQuote, scoringEligible, submitClose, submitOpen, tierFor,
  type Ctx, type EngineEvent, type Market, type Side,
} from '@kestrel/paper-engine'
import { maxDrawdown } from './metrics.ts'
import { barPath, withTriggers } from './path.ts'
import { rng, SETUPS, type Strategy } from './strategies.ts'

/*
 * A season played by a crowd of synthetic traders on real candles, through the real venue and
 * guards, then scored by the real campaign code. It answers one question: do the rules pay the
 * careful traders and starve the bots? Each archetype is one way people farm reward programs.
 */

export type Archetype = 'careful' | 'degen' | 'churner' | 'wash' | 'lazy' | 'underfunded' | 'not_joined'

export const CROWD: Record<Archetype, number> = { careful: 16, degen: 16, churner: 8, wash: 8, lazy: 8, underfunded: 4, not_joined: 4 }

export interface SimMarket {
  market: Market
  candles: Candle[]
  structures: (Structure | null)[]
}

interface Trader {
  id: string
  kind: Archetype
  joined: boolean
  depositUsd: number
  r: () => number
  riskPct: number
  leverage: number
  takeRate: number
  budget: number
  /** setup followers are patient: a few entries a day, not every signal on 5m bars */
  dailyCap: number
  opensPerDay: Map<number, number>
  strategies: Map<string, Strategy[]>
  partner?: string
  equity: { t: number; v: number }[]
  activeDays: Set<number>
  perDay: Map<number, number>
  scored: { eligible: number; withStop: number; volume: number }
  all: { trades: number; withStop: number; volume: number }
  violations: number
}

interface Plan {
  trader: Trader
  side: Side
  margin: number
  leverage: number
  stop?: number
  target?: number
  /** ms after the bar opens; churners act many times inside one bar */
  offset: number
  closeAfter?: number
}

const DAY = 86_400_000

export interface SeasonReport {
  days: number
  rules: SeasonRules
  archetypes: {
    kind: Archetype
    accounts: number
    qualified: number
    flagged: number
    shareFull: number
    shareNaive: number
    avgReturn: number
    avgMaxDrawdown: number
    avgWorstDay: number
    avgEligibleTrades: number
    avgVolume: number
    missing: Partial<Record<Missing, number>>
    out: Partial<Record<Breach, number>>
  }[]
  guardRejections: Record<string, number>
  mirroredPairs: number
}

export function simulateSeason(markets: SimMarket[], seed = 42, window = 300, rules: SeasonRules = DEFAULT_RULES): SeasonReport {
  const START = rules.startBalanceUsd
  const master = rng(seed)
  const traders: Trader[] = []
  for (const [kind, count] of Object.entries(CROWD) as [Archetype, number][]) {
    for (let i = 0; i < count; i++) {
      const r = rng(Math.floor(master() * 2 ** 31))
      const t: Trader = {
        id: `${kind}_${i}`, kind, r,
        joined: kind !== 'not_joined',
        depositUsd: kind === 'underfunded' ? 50 : 100 + Math.floor(r() * 900),
        riskPct: 0.005 + r() * 0.01,
        leverage: [5, 10, 20][Math.floor(r() * 3)],
        takeRate: 0.6 + r() * 0.3,
        budget: kind === 'lazy' ? 3 : Infinity,
        dailyCap: 2 + Math.floor(r() * 4),
        opensPerDay: new Map(),
        strategies: new Map(),
        equity: [], activeDays: new Set(), perDay: new Map(),
        scored: { eligible: 0, withStop: 0, volume: 0 }, all: { trades: 0, withStop: 0, volume: 0 }, violations: 0,
      }
      if (['careful', 'lazy', 'underfunded', 'not_joined'].includes(kind)) {
        for (const m of markets) if (r() < 0.75) t.strategies.set(m.market.id, SETUPS.map(f => f()))
      }
      traders.push(t)
    }
  }
  // wash traders work in pairs that share a funding wallet
  const wash = traders.filter(t => t.kind === 'wash')
  for (let i = 0; i + 1 < wash.length; i += 2) {
    wash[i].partner = wash[i + 1].id
    wash[i + 1].partner = wash[i].id
  }
  const byId = new Map(traders.map(t => [t.id, t]))

  const v = newVenue({ ...DEFAULT_GUARDS })
  for (const t of traders) v.state.balances.set(t.id, START)
  let ids = 0
  const rejections: Record<string, number> = {}
  const opens: OpenRecord[] = []
  const lastPrice = new Map<string, number>()
  const owner = (account: string) => byId.get(account)!

  const n = Math.min(...markets.map(m => m.candles.length))
  const barMs = INTERVAL_MS['5m']
  const first = markets[0].candles[0].t
  const pending = new Map<string, Plan[]>()

  const handle = (m: Market, e: EngineEvent) => {
    if (e.type === 'rejected') {
      rejections[e.reason] = (rejections[e.reason] ?? 0) + 1
      return
    }
    if (e.type !== 'closed') return
    const t = owner(e.position.account)
    const p = e.position
    const notional = p.qty * p.entry
    t.all.trades++
    t.all.volume += 2 * notional
    if (p.stopLoss !== undefined) t.all.withStop++
    if (scoringEligible(p, m, e.at)) {
      t.scored.eligible++
      t.scored.volume += 2 * notional
      if (p.stopLoss !== undefined) t.scored.withStop++
      const day = Math.floor((e.at - first) / DAY)
      t.perDay.set(day, (t.perDay.get(day) ?? 0) + 1)
    }
  }

  const execute = (m: Market, plan: Plan, price: number, now: number) => {
    const t = plan.trader
    const c: Ctx = { market: m, quote: { spot: price, mark: price, ts: now }, now, id: () => `p${++ids}` }
    const e = submitOpen(v, { account: t.id, market: m.id, side: plan.side, margin: plan.margin, leverage: plan.leverage, stopLoss: plan.stop, takeProfit: plan.target, by: 'user' }, c)
    if (e.type === 'rejected') {
      handle(m, e)
      if (['rate_limited', 'cooldown', 'daily_action_cap'].includes(e.reason)) t.violations++
      return
    }
    if (e.type !== 'opened') return
    t.activeDays.add(Math.floor((now - first) / DAY))
    opens.push({ account: t.id, market: m.id, side: plan.side, notional: e.position.qty * e.position.entry, openedAt: now })
    if (plan.closeAfter !== undefined) {
      const at = now + plan.closeAfter
      handle(m, submitClose(v, t.id, e.position.id, 'user', { ...c, quote: { spot: price, mark: price, ts: at }, now: at }))
    }
  }

  const flat = (t: Trader, market: string) => ![...v.state.positions.values()].some(p => p.account === t.id && p.market === market)
  const balance = (t: Trader) => v.state.balances.get(t.id) ?? 0
  const sized = (t: Trader, entry: number, stop: number, leverage: number, m: Market) => {
    const margin = Math.min((balance(t) * t.riskPct) / (Math.abs(entry - stop) / entry) / leverage, balance(t) * 0.9)
    return Math.min(margin, (tierFor(m, leverage)?.maxNotional ?? 0) / leverage)
  }

  for (let i = window; i < n; i++) {
    for (const sm of markets) {
      const m = sm.market
      const bar = sm.candles[i]
      const plans = (pending.get(m.id) ?? []).sort((a, b) => a.offset - b.offset)
      pending.set(m.id, [])
      for (const plan of plans) execute(m, plan, bar.o, bar.t + plan.offset)

      const triggers: number[] = []
      for (const p of v.state.positions.values()) {
        if (p.market !== m.id) continue
        triggers.push(liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage))
        if (p.stopLoss !== undefined) triggers.push(p.stopLoss)
        if (p.takeProfit !== undefined) triggers.push(p.takeProfit)
      }
      const points = withTriggers(barPath(bar), triggers)
      // churner bursts take the first minute of the bar; path quotes start after it
      points.forEach((price, k) => {
        const now = bar.t + 60_000 + Math.floor((k / points.length) * (barMs - 60_000))
        for (const e of onQuote(v, { market: m, quote: { spot: price, mark: price, ts: now }, now, id: () => `p${++ids}` })) handle(m, e)
      })
      lastPrice.set(m.id, bar.c)

      if (i === n - 1) continue
      const s = sm.structures[i]
      const win = sm.candles.slice(i + 1 - window, i + 1)
      const next = pending.get(m.id)!
      const today = Math.floor((bar.t - first) / DAY)
      for (const t of traders) {
        if (!flat(t, m.id)) continue
        const r = t.r
        if (t.strategies.has(m.id) && s && t.budget > 0 && (t.opensPerDay.get(today) ?? 0) < t.dailyCap) {
          for (const strat of t.strategies.get(m.id)!) {
            const sig = strat.next(win, s)
            if (!sig || r() > t.takeRate) continue
            t.budget--
            // counted when planned, so signals on four markets in one bar cannot overshoot the cap
            t.opensPerDay.set(today, (t.opensPerDay.get(today) ?? 0) + 1)
            next.push({ trader: t, side: sig.side, margin: sized(t, bar.c, sig.stop, t.leverage, m), leverage: t.leverage, stop: sig.stop, target: sig.target, offset: 0 })
            break
          }
        } else if (t.kind === 'degen' && r() < 0.004) {
          const long = r() < 0.5
          const lev = [500, 1000, 2000][Math.floor(r() * 3)]
          const margin = Math.min(balance(t) * (0.05 + r() * 0.15), (tierFor(m, lev)?.maxNotional ?? 0) / lev)
          next.push({ trader: t, side: long ? 'long' : 'short', margin, leverage: lev, target: bar.c * (long ? 1.003 : 0.997), offset: 0 })
        } else if (t.kind === 'churner' && r() < 0.05) {
          // eight round trips in under a minute: the guards refuse some, the rest never score
          // sized inside the notional cap, as a working bot would be, so it is the guards that stop it
          const margin = Math.min(balance(t) * 0.2, (tierFor(m, 20)?.maxNotional ?? 0) / 20)
          for (let k = 0; k < 8; k++) next.push({ trader: t, side: r() < 0.5 ? 'long' : 'short', margin, leverage: 20, offset: k * 7_000, closeAfter: 3_000 })
        } else if (t.kind === 'wash' && t.partner && t.id < t.partner && flat(owner(t.partner), m.id) && r() < 0.003) {
          const margin = balance(t) * 0.1
          const lev = 1000
          const cap = Math.min(margin, (tierFor(m, lev)?.maxNotional ?? 0) / lev)
          next.push({ trader: t, side: 'long', margin: cap, leverage: lev, target: bar.c * 1.0025, offset: 0 })
          next.push({ trader: owner(t.partner), side: 'short', margin: cap, leverage: lev, target: bar.c * 0.9975, offset: 500 })
        }
      }
    }
    for (const t of traders) {
      let eq = balance(t)
      for (const p of v.state.positions.values()) {
        if (p.account !== t.id) continue
        const px = lastPrice.get(p.market) ?? p.entry
        eq += p.margin + (p.side === 'long' ? px - p.entry : p.entry - px) * p.qty
      }
      t.equity.push({ t: markets[0].candles[i].t, v: eq })
    }
  }

  // ---- scoring, exactly as the season close would run it
  const days = Math.ceil((markets[0].candles[n - 1].t - markets[0].candles[window].t) / DAY)
  const links: [string, string][] = traders.filter(t => t.partner && t.id < t.partner).map(t => [t.id, t.partner!])
  const clusterOf = clusters(traders.map(t => t.id), links)
  const pairs = mirroredPairs(opens, clusterOf)
  const flagged = new Set(pairs.flatMap(([a, b]) => [a.account, b.account]))

  const statsOf = (t: Trader, naive: boolean): SeasonStats => ({
    account: t.id,
    joined: naive || t.joined,
    depositUsd: naive ? Infinity : t.depositUsd,
    volumeUsd: naive ? Infinity : t.scored.volume,
    seasonDays: days,
    activeDays: t.activeDays.size,
    eligibleTrades: naive ? t.all.trades : t.scored.eligible,
    tradesWithStop: naive ? t.all.withStop : t.scored.withStop,
    violations: naive ? 0 : t.violations,
    returnPct: (t.equity.at(-1)?.v ?? START) / START - 1,
    maxDrawdown: maxDrawdown(t.equity.map(e => e.v)),
    worstDailyLoss: worstDailyLoss(t.equity),
    conduct: !naive && flagged.has(t.id) ? ['wash_trading'] : undefined,
    dailyEligible: Array.from({ length: days }, (_, d) => t.perDay.get(d) ?? 0),
  })

  const full = traders.map(t => statsOf(t, false))
  const base = scoreSeason(full, undefined, rules)
  const referralLinks = [
    { referrer: 'careful_0', referee: 'careful_1' }, { referrer: 'careful_0', referee: 'careful_2' },
    { referrer: 'careful_0', referee: 'lazy_0' }, { referrer: 'degen_0', referee: 'degen_1' },
  ]
  const isRanked = (s: SeasonStats) => missing(s, rules.entry).length === 0 && breaches(s, rules.risk).length === 0
  const qualified = new Set(full.filter(s => isRanked(s) && qualifies({ activeDays: s.activeDays, seasonEligible: true })).map(s => s.account))
  const POOL = 1_000_000_000n
  const fullAlloc = allocate(applyReferrals(base, referralLinks, qualified), POOL)
  const loose: SeasonRules = { ...rules, entry: { ...rules.entry, minEligibleTrades: 1 }, risk: { maxDrawdown: Infinity, maxDailyLoss: Infinity } }
  const naiveAlloc = allocate(scoreSeason(traders.map(t => statsOf(t, true)), undefined, loose), POOL)

  const share = (alloc: Map<string, bigint>, kind: Archetype) =>
    Number(traders.filter(t => t.kind === kind).reduce((a, t) => a + (alloc.get(t.id) ?? 0n), 0n)) / Number(POOL)
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

  return {
    days,
    rules,
    mirroredPairs: pairs.length,
    guardRejections: rejections,
    archetypes: (Object.keys(CROWD) as Archetype[]).map(kind => {
      const group = traders.filter(t => t.kind === kind)
      const stats = group.map(t => full.find(s => s.account === t.id)!)
      const miss: Partial<Record<Missing, number>> = {}
      const out: Partial<Record<Breach, number>> = {}
      for (const s of stats) {
        for (const x of missing(s, rules.entry)) miss[x] = (miss[x] ?? 0) + 1
        for (const x of breaches(s, rules.risk)) out[x] = (out[x] ?? 0) + 1
      }
      return {
        kind,
        accounts: group.length,
        qualified: stats.filter(isRanked).length,
        flagged: group.filter(t => flagged.has(t.id)).length,
        shareFull: share(fullAlloc, kind),
        shareNaive: share(naiveAlloc, kind),
        avgReturn: avg(stats.map(s => s.returnPct)),
        avgMaxDrawdown: avg(stats.map(s => s.maxDrawdown)),
        avgWorstDay: avg(stats.map(s => s.worstDailyLoss)),
        avgEligibleTrades: avg(stats.map(s => s.eligibleTrades)),
        avgVolume: avg(stats.map(s => s.volumeUsd)),
        missing: miss,
        out,
      }
    }),
  }
}
