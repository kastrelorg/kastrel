import type { EngineEvent, Order, Position } from '@kastrel/paper-engine'

export type WriterEvent =
  | EngineEvent
  | { type: 'credited'; at: number; account: string; amount: number; reason: string }
  | { type: 'placed'; at: number; order: Order }
  | { type: 'cancelled'; at: number; orderId: string }

/** One movement of an on-chain asset in a user's wallet, as the indexer read it. */
export interface ChainRow {
  /** chain:tx:logIndex, with :sold or :bought for a swap's two legs; unique, so nothing posts twice */
  key: string
  account: string
  kind: 'deposit' | 'withdrawal' | 'swap'
  token: string
  /** signed base units: positive into the wallet */
  amount: bigint
  /** signed USD at the price when posted (the TWAP mark for KASTR) */
  usd: number
  /** sender of a deposit, recipient of a withdrawal, the caller of a swap */
  counterparty: string
  block: number
  blockHash: string
}

/**
 * What counts toward the season's deposit rule: deposits less withdrawals, each in USD at its own
 * time. Swaps inside the wallet move value between tokens without changing it.
 */
export function heldDepositUsd(rows: ChainRow[]): number {
  const sum = rows.filter(r => r.kind !== 'swap').reduce((s, r) => s + r.usd, 0)
  return Math.max(0, sum)
}

/**
 * What the worker needs from Postgres (packages/db/schema.sql). Each append is one transaction:
 * fills, position events and ledger rows of a single command land together or not at all.
 * Best and worst excursion move every tick and are only written at close, so a restart mid-trade
 * restarts them from the open.
 */
export interface Store {
  append(events: WriterEvent[]): Promise<void>
  snapshot(): Promise<{ balances: [string, number][]; positions: Position[]; orders: Order[] }>
  /** lowercase wallet contract address to account id */
  wallets(): Promise<Map<string, string>>
  /** true when a paper credit with this reference is already in the ledger; the ledger's unique key makes posting twice a no-op */
  hasCredit(ref: string): Promise<boolean>
  /** Writes the chain entry and its ledger row in one transaction. False when the key was already posted. */
  post(row: ChainRow): Promise<boolean>
  /** posted entries from this block on, not counting reversed ones */
  recentEntries(sinceBlock: number): Promise<ChainRow[]>
  /** Marks an entry reorged and posts the negated ledger row, in one transaction. False when it already was. */
  reverse(key: string): Promise<boolean>
  cursor(name: string): Promise<number | null>
  setCursor(name: string, value: number): Promise<void>
}

/** For tests and local runs without a database. */
export function memoryStore() {
  const events: WriterEvent[] = []
  const entries = new Map<string, ChainRow & { reorged?: boolean }>()
  /** the on-chain side of the ledger: one row per post, a negated one per reversal */
  const ledger: { account: string; asset: string; kind: string; amount: bigint; usd: number; ref: string }[] = []
  const cursors = new Map<string, number>()
  const wallets = new Map<string, string>()
  let failNext = false
  let failPosts = 0
  const store: Store = {
    async append(e) {
      if (failNext) {
        failNext = false
        throw new Error('database unavailable')
      }
      // copied, as a database would: the engine keeps mutating the live position objects
      events.push(...structuredClone(e))
    },
    async snapshot() {
      const balances = new Map<string, number>()
      const positions = new Map<string, Position>()
      const orders = new Map<string, Order>()
      for (const e of events) {
        if (e.type === 'credited') balances.set(e.account, (balances.get(e.account) ?? 0) + e.amount)
        if (e.type === 'placed') orders.set(e.order.id, structuredClone(e.order))
        if (e.type === 'cancelled') orders.delete(e.orderId)
        if (e.type === 'order_triggered') orders.delete(e.orderId)
        if (e.type === 'funding') {
          const p = positions.get(e.positionId)
          if (p) {
            p.margin -= e.amount
            p.fundingPaid += e.amount
          }
        }
        if (e.type === 'opened') {
          positions.set(e.position.id, structuredClone(e.position))
          balances.set(e.position.account, (balances.get(e.position.account) ?? 0) - e.position.margin - e.fee)
        }
        if (e.type === 'closed') {
          positions.delete(e.position.id)
          balances.set(e.position.account, (balances.get(e.position.account) ?? 0) + e.payout)
        }
      }
      return { balances: [...balances], positions: [...positions.values()], orders: [...orders.values()] }
    },
    async wallets() {
      return new Map(wallets)
    },
    async hasCredit(ref) {
      return events.some(e => e.type === 'credited' && e.reason === ref)
    },
    async post(row) {
      if (failPosts > 0 && failPosts--) throw new Error('database unavailable')
      if (entries.has(row.key)) return false
      entries.set(row.key, { ...row })
      ledger.push({ account: row.account, asset: row.token, kind: row.kind, amount: row.amount, usd: row.usd, ref: row.key })
      return true
    },
    async recentEntries(since) {
      return [...entries.values()].filter(e => e.block >= since && !e.reorged)
    },
    async reverse(key) {
      const e = entries.get(key)
      if (!e || e.reorged) return false
      e.reorged = true
      ledger.push({ account: e.account, asset: e.token, kind: e.kind, amount: -e.amount, usd: -e.usd, ref: `${key}:reorg` })
      return true
    },
    async cursor(name) {
      return cursors.get(name) ?? null
    },
    async setCursor(name, value) {
      cursors.set(name, value)
    },
  }
  return {
    store, events, entries, ledger,
    addWallet: (address: string, account: string) => void wallets.set(address.toLowerCase(), account),
    failNextAppend: () => (failNext = true),
    failPosts: (n: number) => (failPosts = n),
  }
}
