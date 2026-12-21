import {
  applyFunding, newVenue, onQuote, submitCancel, submitClose, submitOpen, submitPlace,
  type Ctx, type Market, type OpenRequest, type Order, type Quote, type Signed,
} from '@kastrel/paper-engine'
import type { Store, WriterEvent } from './store.ts'

/*
 * The single writer. Every change to paper state (orders from users and the agent, price ticks,
 * funding, credits) goes through one queue, so a close and a liquidation of the same position can
 * never race. One process handles every market; paper volume is far below what one queue can do.
 *
 * Memory is never allowed to run ahead of the database: if a write fails the writer refuses all
 * further work and the process restarts from the last snapshot.
 */

export type Command =
  | { kind: 'open'; req: OpenRequest; signed?: Signed }
  | { kind: 'close'; market: string; account: string; positionId: string; by: 'user' | 'agent'; signed?: Signed }
  | { kind: 'place'; order: Omit<Order, 'id' | 'createdAt'>; signed?: Signed }
  | { kind: 'cancel'; market: string; account: string; orderId: string }
  | { kind: 'funding'; market: string; rate: number }
  | { kind: 'credit'; account: string; amount: number; reason: string }

export interface WriterDeps {
  markets: Map<string, Market>
  store: Store
  publish(events: WriterEvent[]): void
  now?: () => number
  id?: () => string
}

export function createWriter(d: WriterDeps) {
  const venue = newVenue()
  const quotes = new Map<string, Quote>()
  const now = d.now ?? Date.now
  const id = d.id ?? (() => crypto.randomUUID())
  let broken: Error | null = null
  let chain: Promise<unknown> = Promise.resolve()

  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(() => {
      if (broken) throw new Error(`writer stopped: ${broken.message}`)
      return fn()
    })
    chain = p.catch(() => {})
    return p
  }

  const ctxFor = (market: string): Ctx | null => {
    const m = d.markets.get(market)
    const q = quotes.get(market)
    return m && q ? { market: m, quote: q, now: now(), id } : null
  }

  async function persist(events: WriterEvent[]) {
    if (!events.length) return
    try {
      await d.store.append(events)
    } catch (err) {
      broken = err instanceof Error ? err : new Error(String(err))
      throw broken
    }
    d.publish(events)
  }

  const reject = (reason: string): WriterEvent => ({ type: 'rejected', at: now(), reason })

  async function apply(cmd: Command): Promise<WriterEvent | Order | boolean> {
    switch (cmd.kind) {
      case 'credit': {
        // the indexer retries after partial failures; the same reference never moves money twice
        if (await d.store.hasCredit(cmd.reason)) return false
        venue.state.balances.set(cmd.account, (venue.state.balances.get(cmd.account) ?? 0) + cmd.amount)
        const e: WriterEvent = { type: 'credited', at: now(), account: cmd.account, amount: cmd.amount, reason: cmd.reason }
        await persist([e])
        return e
      }
      case 'cancel': {
        const ok = submitCancel(venue, cmd.orderId, cmd.account)
        if (ok) await persist([{ type: 'cancelled', at: now(), orderId: cmd.orderId }])
        return ok
      }
      case 'funding': {
        const ctx = ctxFor(cmd.market)
        if (!ctx) return reject('no_price')
        await persist(applyFunding(venue.state, cmd.rate, ctx))
        return true
      }
      case 'place': {
        const ctx = ctxFor(cmd.order.market)
        if (!ctx) return reject('no_price')
        const o = submitPlace(venue, cmd.order, ctx, cmd.signed)
        if ('id' in o) await persist([{ type: 'placed', at: now(), order: o }])
        return o
      }
      case 'open': {
        const ctx = ctxFor(cmd.req.market)
        if (!ctx) return reject('no_price')
        const e = submitOpen(venue, cmd.req, ctx, cmd.signed)
        if (e.type !== 'rejected') await persist([e])
        return e
      }
      case 'close': {
        const ctx = ctxFor(cmd.market)
        if (!ctx) return reject('no_price')
        const e = submitClose(venue, cmd.account, cmd.positionId, cmd.by, ctx, cmd.signed)
        if (e.type !== 'rejected') await persist([e])
        return e
      }
    }
  }

  return {
    venue,
    /** Rebuild state from the database before taking any work. */
    restore: () =>
      serial(async () => {
        const snap = await d.store.snapshot()
        venue.state.balances = new Map(snap.balances)
        venue.state.positions = new Map(snap.positions.map(p => [p.id, p]))
        venue.state.orders = new Map(snap.orders.map(o => [o.id, o]))
      }),
    quote: (market: string, q: Quote) =>
      serial(async () => {
        quotes.set(market, q)
        const ctx = ctxFor(market)
        if (ctx) await persist(onQuote(venue, ctx))
      }),
    submit: (cmd: Command) => serial(() => apply(cmd)),
    get stopped() {
      return broken
    },
  }
}

export type Writer = ReturnType<typeof createWriter>
