import type { Market, Position, Quote } from './types.ts'

export interface GuardConfig {
  maxOpensPerMinute: number
  maxActionsPerDay: number
  /** wait after a close before opening the same market again */
  reopenCooldownMs: number
  maxQuoteAgeMs: number
  /** spot and mark further apart than this freezes trading on the market */
  maxDivergence: number
  maxOpenPositions: number
  nonceWindowMs: number
}

export const DEFAULT_GUARDS: GuardConfig = {
  maxOpensPerMinute: 6,
  maxActionsPerDay: 400,
  reopenCooldownMs: 5_000,
  maxQuoteAgeMs: 3_000,
  maxDivergence: 0.02,
  maxOpenPositions: 20,
  nonceWindowMs: 60_000,
}

export type Verdict = { ok: true } | { ok: false; reason: string; retryAfterMs?: number }
const OK: Verdict = { ok: true }

export function checkRate(opensAt: number[], actionsToday: number, now: number, cfg = DEFAULT_GUARDS): Verdict {
  const recent = opensAt.filter(t => now - t < 60_000)
  if (recent.length >= cfg.maxOpensPerMinute) {
    return { ok: false, reason: 'rate_limited', retryAfterMs: 60_000 - (now - Math.min(...recent)) }
  }
  if (actionsToday >= cfg.maxActionsPerDay) return { ok: false, reason: 'daily_action_cap' }
  return OK
}

export function checkCooldown(lastCloseAt: number | undefined, now: number, cfg = DEFAULT_GUARDS): Verdict {
  if (lastCloseAt === undefined) return OK
  const left = cfg.reopenCooldownMs - (now - lastCloseAt)
  return left > 0 ? { ok: false, reason: 'cooldown', retryAfterMs: left } : OK
}

export function checkQuote(q: Quote, now: number, cfg = DEFAULT_GUARDS): Verdict {
  if (now - q.ts > cfg.maxQuoteAgeMs) return { ok: false, reason: 'stale_price' }
  if (Math.abs(q.spot - q.mark) / q.mark > cfg.maxDivergence) return { ok: false, reason: 'price_divergence' }
  return OK
}

/** Replay protection for signed order requests. `seen` maps nonce to timestamp and is pruned here. */
export function checkNonce(seen: Map<string, number>, nonce: string, signedAt: number, now: number, cfg = DEFAULT_GUARDS): Verdict {
  for (const [n, t] of seen) if (now - t > cfg.nonceWindowMs) seen.delete(n)
  if (Math.abs(now - signedAt) > cfg.nonceWindowMs) return { ok: false, reason: 'expired_request' }
  if (seen.has(nonce)) return { ok: false, reason: 'replayed_request' }
  seen.set(nonce, signedAt)
  return OK
}

/** Profit from a degen trade closed inside the minimum hold is dropped. Losses always stand. */
export const forfeits = (p: Position, market: Market, closedAt: number, grossPnl: number): boolean =>
  p.degen && grossPnl > 0 && closedAt - p.openedAt < market.minHoldMs

/** Only trades that were held and sized like real trades count toward season points. */
export const scoringEligible = (p: Position, market: Market, closedAt: number): boolean =>
  closedAt - p.openedAt >= market.minHoldMs && p.qty * p.entry >= market.minNotional

/** Share of closes inside the minimum hold. A high ratio raises a risk flag for review. */
export function churnRatio(holdTimesMs: number[], minHoldMs: number): number {
  if (!holdTimesMs.length) return 0
  return holdTimesMs.filter(t => t < minHoldMs).length / holdTimesMs.length
}
