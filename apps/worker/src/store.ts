import type { EngineEvent, Order, Position } from '@kestrel/paper-engine'

export type WriterEvent =
  | EngineEvent
  | { type: 'credited'; at: number; account: string; amount: number; reason: string }
  | { type: 'placed'; at: number; order: Order }
  | { type: 'cancelled'; at: number; orderId: string }

export interface DepositRow {
  /** chain:tx:logIndex, unique: a transfer can only ever be credited once */
  key: string
  account: string
  token: string
  amount: bigint
  usd: number
  block: number
  blockHash: string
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
  /** lowercase deposit address to account id */
  vaults(): Promise<Map<string, string>>
  /** true when a credit with this reference is already in the ledger; the ledger's unique key makes posting twice a no-op */
  hasCredit(ref: string): Promise<boolean>
  hasDeposit(key: string): Promise<boolean>
  recordDeposit(row: DepositRow): Promise<void>
  recentDeposits(sinceBlock: number): Promise<DepositRow[]>
  markReorged(key: string): Promise<void>
  cursor(name: string): Promise<number | null>
  setCursor(name: string, value: number): Promise<void>
}

/** For tests and local runs without a database. */
export function memoryStore() {
  const events: WriterEvent[] = []
  const deposits = new Map<string, DepositRow & { reorged?: boolean }>()
  const cursors = new Map<string, number>()
  const vaults = new Map<string, string>()
  let failNext = false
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
    async vaults() {
      return new Map(vaults)
    },
    async hasCredit(ref) {
      return events.some(e => e.type === 'credited' && e.reason === ref)
    },
    async hasDeposit(key) {
      return deposits.has(key)
    },
    async recordDeposit(row) {
      deposits.set(row.key, row)
    },
    async recentDeposits(since) {
      return [...deposits.values()].filter(d => d.block >= since && !d.reorged)
    },
    async markReorged(key) {
      const d = deposits.get(key)
      if (d) d.reorged = true
    },
    async cursor(name) {
      return cursors.get(name) ?? null
    },
    async setCursor(name, value) {
      cursors.set(name, value)
    },
  }
  return {
    store, events, deposits,
    addVault: (address: string, account: string) => void vaults.set(address.toLowerCase(), account),
    failNextAppend: () => (failNext = true),
  }
}
