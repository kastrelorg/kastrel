import { cancel, close, move, newState, open, place, setStops, tick, type Gate } from './engine.ts'
import { checkCooldown, checkNonce, checkQuote, checkRate, DEFAULT_GUARDS, type GuardConfig } from './guards.ts'
import type { Ctx, EngineEvent, OpenRequest, Order, State, StopChange } from './types.ts'

/*
 * The only door into the engine. Guards run first, then the engine, so no caller (route, agent,
 * worker, backtest) can open a position without the bot checks. One venue per market writer.
 */

interface Activity {
  opensAt: number[]
  day: number
  actions: number
  lastCloseAt: Map<string, number>
}

export interface Venue {
  state: State
  guards: GuardConfig
  activity: Map<string, Activity>
  nonces: Map<string, number>
  /** accounts out of the season: they may still close, never open or place */
  out: Set<string>
}

export interface Signed {
  nonce: string
  signedAt: number
}

const DAY = 86_400_000

export const newVenue = (guards: GuardConfig = DEFAULT_GUARDS): Venue =>
  ({ state: newState(), guards, activity: new Map(), nonces: new Map(), out: new Set() })

function activityOf(v: Venue, account: string, now: number): Activity {
  let a = v.activity.get(account)
  if (!a) v.activity.set(account, (a = { opensAt: [], day: 0, actions: 0, lastCloseAt: new Map() }))
  const day = Math.floor(now / DAY)
  if (a.day !== day) {
    a.day = day
    a.actions = 0
  }
  a.opensAt = a.opensAt.filter(t => now - t < 60_000)
  return a
}

const rejected = (at: number, reason: string): EngineEvent => ({ type: 'rejected', at, reason })

function signedOk(v: Venue, signed: Signed | undefined, now: number): string | null {
  if (!signed) return null
  const n = checkNonce(v.nonces, signed.nonce, signed.signedAt, now, v.guards)
  return n.ok ? null : n.reason
}

const countOpen = (v: Venue, account: string) => [...v.state.positions.values()].filter(p => p.account === account).length

export function submitOpen(v: Venue, req: OpenRequest, ctx: Ctx, signed?: Signed): EngineEvent {
  const now = ctx.now
  const bad = signedOk(v, signed, now)
  if (bad) return rejected(now, bad)
  if (v.out.has(req.account)) return rejected(now, 'season_out')
  if (ctx.quote.halted) return rejected(now, 'market_halted')
  const q = checkQuote(ctx.quote, now, v.guards)
  if (!q.ok) return rejected(now, q.reason)
  const a = activityOf(v, req.account, now)
  const r = checkRate(a.opensAt, a.actions, now, v.guards)
  if (!r.ok) return rejected(now, r.reason)
  const c = checkCooldown(a.lastCloseAt.get(req.market), now, v.guards)
  if (!c.ok) return rejected(now, c.reason)
  if (countOpen(v, req.account) >= v.guards.maxOpenPositions) return rejected(now, 'too_many_positions')

  const e = open(v.state, req, ctx)
  a.actions++
  if (e.type === 'opened') a.opensAt.push(now)
  return e
}

/**
 * Closing is never rate limited: blocking an exit is worse than any bot. It still refuses a stale
 * price, because closing at an old better price is exactly the latency trade the guards exist for.
 */
export function submitClose(v: Venue, account: string, positionId: string, by: 'user' | 'agent', ctx: Ctx, signed?: Signed, fraction = 1): EngineEvent {
  const now = ctx.now
  const bad = signedOk(v, signed, now)
  if (bad) return rejected(now, bad)
  const p = v.state.positions.get(positionId)
  if (!p || p.account !== account) return rejected(now, 'unknown_position')
  if (now - ctx.quote.ts > v.guards.maxQuoteAgeMs) return rejected(now, 'stale_price')
  const e = close(v.state, positionId, by, ctx, fraction)
  const a = activityOf(v, account, now)
  a.actions++
  if (e.type === 'closed') a.lastCloseAt.set(p.market, now)
  return e
}

export function submitPlace(v: Venue, o: Omit<Order, 'id' | 'createdAt'>, ctx: Ctx, signed?: Signed): Order | EngineEvent {
  const bad = signedOk(v, signed, ctx.now)
  if (bad) return rejected(ctx.now, bad)
  if (v.out.has(o.account)) return rejected(ctx.now, 'season_out')
  const a = activityOf(v, o.account, ctx.now)
  if (a.actions >= v.guards.maxActionsPerDay) return rejected(ctx.now, 'daily_action_cap')
  a.actions++
  return place(v.state, o, ctx)
}

/** Not rate limited: a stop is how risk goes down. Refuses a stale price, which could put it on the wrong side. */
export function submitStops(v: Venue, account: string, positionId: string, change: StopChange, ctx: Ctx, signed?: Signed): string | null {
  const bad = signedOk(v, signed, ctx.now)
  if (bad) return bad
  if (v.state.positions.get(positionId)?.account !== account) return 'unknown_position'
  if (ctx.now - ctx.quote.ts > v.guards.maxQuoteAgeMs) return 'stale_price'
  return setStops(v.state, positionId, change, ctx)
}

/** Counts toward the daily cap like placing does, or moving one order all day would be a way around it. */
export function submitMove(v: Venue, account: string, orderId: string, trigger: number, ctx: Ctx, signed?: Signed): string | null {
  const bad = signedOk(v, signed, ctx.now)
  if (bad) return bad
  if (v.out.has(account)) return 'season_out'
  const a = activityOf(v, account, ctx.now)
  if (a.actions >= v.guards.maxActionsPerDay) return 'daily_action_cap'
  a.actions++
  return move(v.state, orderId, account, trigger, ctx.market)
}

export const submitCancel = (v: Venue, orderId: string, account: string): boolean => cancel(v.state, orderId, account)

/**
 * Price update. Closes from stops, targets and liquidations start the re-entry cooldown too, and an
 * order that triggers meets the same limits as an open by hand, or resting orders would be the way
 * around them. One that comes too soon keeps resting. It counted toward the day when it was placed.
 */
export function onQuote(v: Venue, ctx: Ctx): EngineEvent[] {
  const { now } = ctx
  const gate: Gate = (o, soFar) => {
    if (v.out.has(o.account)) return 'season_out'
    const a = activityOf(v, o.account, now)
    const mine = soFar.filter(e => (e.type === 'opened' || e.type === 'closed') && e.position.account === o.account)
    const opens = mine.filter(e => e.type === 'opened').map(() => now)
    const justClosed = mine.some(e => e.type === 'closed' && e.position.market === o.market)
    if (justClosed || !checkRate([...a.opensAt, ...opens], 0, now, v.guards).ok || !checkCooldown(a.lastCloseAt.get(o.market), now, v.guards).ok) return 'wait'
    return countOpen(v, o.account) >= v.guards.maxOpenPositions ? 'too_many_positions' : null
  }
  const events = tick(v.state, ctx, gate)
  for (const e of events) {
    if (e.type === 'closed') activityOf(v, e.position.account, now).lastCloseAt.set(e.position.market, now)
    if (e.type === 'opened') activityOf(v, e.position.account, now).opensAt.push(now)
  }
  return events
}
