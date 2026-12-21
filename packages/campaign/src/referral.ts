// no 0/O, 1/I/L: codes get read aloud and typed from screenshots
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

export function makeCode(randomBytes: (n: number) => Uint8Array, length = 6): string {
  // rejection sampling keeps every character equally likely
  const limit = 256 - (256 % ALPHABET.length)
  let out = ''
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < limit && out.length < length) out += ALPHABET[b % ALPHABET.length]
    }
  }
  return out
}

/** A linked X handle doubles as a vanity referral code: /@handle on our own domain */
export function normalizeHandle(raw: string): string | null {
  const h = raw.trim().replace(/^@/, '').toLowerCase()
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null
}

export interface ReferralConfig {
  /** referrer earns this share of each qualified referee's base score */
  rate: number
  /** qualified referees get this boost on their own score */
  refereeBoost: number
  /** referral bonus can never exceed this share of the referrer's own score */
  capOfOwn: number
  minActiveDays: number
}

export const DEFAULT_REFERRAL: ReferralConfig = {
  rate: 0.1,
  refereeBoost: 0.05,
  capOfOwn: 0.5,
  minActiveDays: 3,
}

export interface BindInput {
  referee: string
  referrer: string
  refereeHasTraded: boolean
  sameCluster: boolean
  /** referrer of an account, to walk the chain */
  referrerOf: (account: string) => string | undefined
}

export type Verdict = { ok: true } | { ok: false; reason: string }

/** Binding is first-touch, before the first trade, and permanent. */
export function canBind(i: BindInput): Verdict {
  if (i.referee === i.referrer) return { ok: false, reason: 'self_referral' }
  if (i.refereeHasTraded) return { ok: false, reason: 'already_trading' }
  if (i.sameCluster) return { ok: false, reason: 'linked_accounts' }
  let cur: string | undefined = i.referrer
  for (let depth = 0; cur && depth < 32; depth++) {
    if (cur === i.referee) return { ok: false, reason: 'referral_cycle' }
    cur = i.referrerOf(cur)
  }
  return { ok: true }
}

/**
 * A referee counts once they are ranked in the season themselves (pass `ranked()` from rules.ts as
 * `seasonEligible`: entry rules met, no loss line or conduct breach) and show up on 3 days.
 */
export const qualifies = (s: { activeDays: number; seasonEligible: boolean }, cfg = DEFAULT_REFERRAL): boolean =>
  s.seasonEligible && s.activeDays >= cfg.minActiveDays

/**
 * Applied after scoreSeason and before allocate. Bonuses come from the pool, nobody's score is
 * reduced, and someone who only recruits and never trades earns nothing.
 */
export function applyReferrals(
  base: Map<string, number>,
  links: { referrer: string; referee: string }[],
  qualified: Set<string>,
  cfg = DEFAULT_REFERRAL,
): Map<string, number> {
  const out = new Map(base)
  const earned = new Map<string, number>()
  for (const { referrer, referee } of links) {
    if (!qualified.has(referee)) continue
    const s = base.get(referee) ?? 0
    out.set(referee, (out.get(referee) ?? 0) + s * cfg.refereeBoost)
    earned.set(referrer, (earned.get(referrer) ?? 0) + s * cfg.rate)
  }
  for (const [referrer, bonus] of earned) {
    const own = base.get(referrer) ?? 0
    out.set(referrer, (out.get(referrer) ?? 0) + Math.min(bonus, own * cfg.capOfOwn))
  }
  return out
}
