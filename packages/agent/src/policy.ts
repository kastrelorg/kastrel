import type { Level, ToolDef } from './tools.ts'

/** All of it is the user's: the level, the stop button and the numbers. The model only ever reads them. */
export interface Limits {
  level: Level
  killSwitch: boolean
  markets: string[]
  maxLeverage: number
  maxMarginPerTrade: number
  maxOpenPositions: number
  /** realized loss today, in USD, at which the agent stops opening trades */
  dailyLossStop: number
  /** at level 3, proposals under this confidence still wait for a tap */
  minConfidence: number
}

export const DEFAULT_LIMITS: Limits = {
  level: 2,
  killSwitch: false,
  markets: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP', 'KASTR-PERP'],
  maxLeverage: 20,
  maxMarginPerTrade: 500,
  maxOpenPositions: 3,
  dailyLossStop: 1000,
  minConfidence: 0.7,
}

/** The numbers the user sets for the agent. DEFAULT_LIMITS holds what we suggest. */
export type UserLimits = Pick<Limits, 'maxLeverage' | 'maxMarginPerTrade' | 'maxOpenPositions' | 'dailyLossStop'>

/** Whole numbers, from and up to. The upper ends are what the paper engine allows anyone. */
export const LIMIT_RANGE: Record<keyof UserLimits, readonly [least: number, most: number]> = {
  maxLeverage: [1, 2000],
  maxMarginPerTrade: [10, 100_000],
  maxOpenPositions: [1, 20],
  dailyLossStop: [10, 100_000],
}
export const LIMIT_NAMES = Object.keys(LIMIT_RANGE) as (keyof UserLimits)[]

export const inRange = (name: keyof UserLimits, x: unknown): x is number =>
  Number.isInteger(x) && (x as number) >= LIMIT_RANGE[name][0] && (x as number) <= LIMIT_RANGE[name][1]

/** Limits that come from outside, all four or nothing. Anything else in there is left behind. */
export function userLimits(x: unknown): UserLimits | null {
  if (!x || typeof x !== 'object') return null
  const all = LIMIT_NAMES.map(name => [name, (x as Record<string, unknown>)[name]] as const)
  return all.every(([name, value]) => inRange(name, value)) ? (Object.fromEntries(all) as unknown as UserLimits) : null
}

export interface AccountView {
  positions: { id: string; market: string; side: 'long' | 'short'; stopLoss?: number }[]
  orders: { id: string; market: string }[]
  /** negative when the day is down */
  realizedToday: number
  /** set by the server from the calendar (highImpactNear) while a high-impact US release is near */
  eventGuard?: { release: string; at: number }
  /** the user's wallet contract as last read from chain; absent before it is deployed */
  wallet?: WalletView
}

/**
 * The wallet contract enforces every one of these again on chain. Policy checks them first so a
 * refusal comes back as a reason the agent can explain, not as a reverted transaction.
 */
export interface WalletView {
  /**
   * There is no agent signer: the owner signs every swap in their own wallet app. The contract puts no
   * caps on its owner, so what holds here is that nothing goes through without them.
   */
  ownerSigns?: boolean
  /** the agent's signer is the wallet's operator */
  agentEnabled: boolean
  /** the platform's guardian has stopped every operator */
  paused: boolean
  /** pools the owner approved for the agent, with the symbols of their two tokens */
  pools: { id: string; tokens: [string, string] }[]
  /** by symbol, in whole tokens */
  balances: Record<string, number>
  /** what is left of today's swap allowance, by symbol, in whole tokens */
  capLeft: Record<string, number>
}

export type Decision =
  | { kind: 'allow' }
  | { kind: 'ask'; reason: string }
  | { kind: 'deny'; reason: string }

const allow: Decision = { kind: 'allow' }
const ask = (reason: string): Decision => ({ kind: 'ask', reason })
const deny = (reason: string): Decision => ({ kind: 'deny', reason })

/**
 * The only place that decides what the agent may do. It runs on the server for every call,
 * again when an approval comes back, and never trusts anything the model says about limits.
 */
export function authorize(tool: ToolDef, input: Record<string, unknown>, limits: Limits, account: AccountView): Decision {
  if (limits.killSwitch && tool.runs !== 'server') return deny('kill_switch')
  if (limits.level < tool.minLevel) return deny(`needs_level_${tool.minLevel}`)
  if (tool.runs !== 'gated') return allow

  const delegated = limits.level === 3
  switch (tool.name) {
    case 'propose_order': {
      if (!limits.markets.includes(input.market as string)) return deny('market_not_allowed')
      if ((input.leverage as number) > limits.maxLeverage) return deny('leverage_over_limit')
      if ((input.margin as number) > limits.maxMarginPerTrade) return deny('margin_over_limit')
      if (account.positions.length >= limits.maxOpenPositions) return deny('too_many_positions')
      if (-account.realizedToday >= limits.dailyLossStop) return deny('daily_loss_stop')
      // spreads widen and stops slip around big releases: even level 3 waits for a tap
      if (account.eventGuard) return ask('high_impact_event')
      if (!delegated) return ask('needs_approval')
      return (input.confidence as number) >= limits.minConfidence ? allow : ask('below_confidence_threshold')
    }
    case 'close_position': {
      // closing only ever reduces risk, so the daily loss stop does not apply
      if (!account.positions.some(p => p.id === input.position_id)) return deny('not_owned')
      return delegated ? allow : ask('needs_approval')
    }
    case 'set_stop': {
      const pos = account.positions.find(p => p.id === input.position_id)
      if (!pos) return deny('not_owned')
      const next = input.stop_loss as number
      const tightens = pos.stopLoss !== undefined && (pos.side === 'long' ? next > pos.stopLoss : next < pos.stopLoss)
      return delegated && tightens ? allow : ask(tightens ? 'needs_approval' : 'loosens_stop')
    }
    case 'cancel_order': {
      if (!account.orders.some(o => o.id === input.order_id)) return deny('not_owned')
      return delegated ? allow : ask('needs_approval')
    }
    case 'wallet_swap': {
      const w = account.wallet
      if (!w) return deny('no_wallet')
      if (!w.ownerSigns && w.paused) return deny('operators_paused')
      if (!w.ownerSigns && !w.agentEnabled) return deny('agent_not_enabled')
      const pool = w.pools.find(p => p.id === input.pool)
      if (!pool) return deny('pool_not_allowed')
      const sell = input.sell as string
      const amount = input.amount as number
      if (!pool.tokens.includes(sell)) return deny('token_not_in_pool')
      if (!(amount > 0)) return deny('zero_amount')
      if (amount > (w.balances[sell] ?? 0)) return deny('over_balance')
      if (w.ownerSigns) return ask('owner_signs')
      if (amount > (w.capLeft[sell] ?? 0)) return deny('over_daily_cap')
      // the owner's allowance is the delegation: inside it, level 3 needs no tap
      return delegated ? allow : ask('needs_approval')
    }
    default:
      return deny('unknown_gated_tool')
  }
}
