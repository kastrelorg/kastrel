import { INTERVAL_MS, type Interval } from '@kastrel/market'
import { DEFAULT_RULES, watchRisk } from '@kastrel/campaign'
import {
  applyFunding, BIG_CAPS, newState, onQuote, open, place, submitCancel, submitClose, submitMove, submitOpen, submitPlace, submitStops,
  type Ctx, type EngineEvent, type Order, type Side, type StopChange, type Venue,
} from '@kastrel/paper-engine'
import { accountEquity, closedTrade, freshSnapshot, ME, replay, venueFrom, type JournalRow, type Snapshot } from './ledger.ts'
import { coinOf } from './format.ts'
import { COINS, ctxs, onMark, quoteOf, rest, type Coin } from './live.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'

/*
 * The practice account. It runs the same venue as the worker, in this browser, and is kept in
 * localStorage: there is no sign-in yet, so nothing here leaves the device or counts for a season.
 */

const KEY = 'kastrel.account.v1'
const HOUR = 3_600_000

export const account = signal<Snapshot>(freshSnapshot(DEFAULT_RULES.startBalanceUsd, 0))
/** other-tab: a second tab must not run the same account, or one close would be booked twice */
export const access = signal<'loading' | 'ready' | 'other-tab'>('loading')
/** markets whose missed time could not be replayed yet; they do not trade until it is */
export const behind = signal<string[]>([])
export const toast = signal<{ id: number; text: string; tone: 'good' | 'bad' | 'plain' } | null>(null)
let toastId = 0
export const say = (text: string, tone: 'good' | 'bad' | 'plain' = 'plain') => toast.set({ id: ++toastId, text, tone })

let venue: Venue
let current = new Set<Coin>()
let fundedHour = 0
const id = () => crypto.randomUUID().slice(0, 12)
const marketOf = (coin: Coin) => BIG_CAPS[coin]
export const markOf = (market: string) => ctxs[coinOf(market) as Coin]?.get()?.mark

function ctxFor(coin: Coin): Ctx | null {
  const quote = quoteOf(coin)
  return quote && { market: marketOf(coin), quote, now: Date.now(), id }
}

function read(): Snapshot {
  const raw = saved(KEY)
  if (!raw) return freshSnapshot(DEFAULT_RULES.startBalanceUsd, Date.now())
  const s = JSON.parse(raw) as Snapshot
  if (s.v !== 1) throw new Error(`unknown account version ${s.v}`)
  return s
}

let savedAt = 0
function publish(change: Partial<Snapshot> = {}, save = true) {
  const now = Date.now()
  const next: Snapshot = {
    ...account.get(), ...change,
    balance: venue.state.balances.get(ME) ?? 0,
    positions: [...venue.state.positions.values()].map(p => ({ ...p })),
    orders: [...venue.state.orders.values()],
    // a market still waiting for its replay must not lose the time it missed
    seenAt: behind.get().length ? account.get().seenAt : now,
  }
  account.set(next)
  if (save || now - savedAt > 5000) {
    savedAt = now
    localStorage.setItem(KEY, JSON.stringify(next))
  }
}

const CLOSED: Record<string, string> = { take_profit: 'Target hit', stop_loss: 'Stop hit', liquidation: 'Liquidated', user: 'Closed', agent: 'Closed by Kastrel' }

/** Books what the engine did. Returns true when anything changed. */
function book(events: EngineEvent[], quiet = false): boolean {
  const closed = events.filter(e => e.type === 'closed').map(e => closedTrade(e, marketOf(coinOf(e.position.market) as Coin)))
  for (const t of closed) if (!quiet) say(`${CLOSED[t.reason]}: ${t.market} ${t.net >= 0 ? '+' : '\u2212'}$${Math.abs(t.net).toFixed(2)}`, t.net >= 0 ? 'good' : 'bad')
  if (closed.length) account.update(s => ({ ...s, history: [...closed.reverse(), ...s.history].slice(0, 2000) }))
  return events.some(e => e.type !== 'rejected')
}

export const equityNow = (): number | null => accountEquity(account.get().balance, account.get().positions, markOf)

function riskCheck() {
  const s = account.get()
  const eq = equityNow()
  if (eq === null || s.breach) return
  const { watch, breach } = watchRisk(s.watch, eq, Date.now())
  const change: Partial<Snapshot> = {
    watch,
    worstDrawdown: Math.max(s.worstDrawdown, watch.peak > 0 ? (watch.peak - eq) / watch.peak : 0),
    worstDay: Math.max(s.worstDay, watch.dayOpen > 0 ? (watch.dayOpen - eq) / watch.dayOpen : 0),
  }
  if (breach) {
    // the season rule, applied to practice as well: out at once, everything closed at mark
    change.breach = breach
    venue.out.add(ME)
    for (const o of [...venue.state.orders.values()]) submitCancel(venue, o.id, ME)
    for (const p of [...venue.state.positions.values()]) {
      const ctx = ctxFor(coinOf(p.market) as Coin)
      if (ctx) book([submitClose(venue, ME, p.id, 'user', ctx)])
    }
    say(breach === 'daily_loss' ? 'Out: the account fell 10% in a day.' : 'Out: the account fell 30% from its peak.', 'bad')
  }
  publish(change, !!breach)
}

/** Replays a market from the last time this account saw a price. */
async function catchUp(coin: Coin, since: number) {
  const market = marketOf(coin)
  const used = [...venue.state.positions.values(), ...venue.state.orders.values()].some(x => x.market === market.id)
  const gap = Date.now() - since
  if (used && gap > 60_000) {
    // the API keeps the latest 5000 candles per interval, so a long absence is replayed on wider ones
    const interval: Interval = gap < 4500 * INTERVAL_MS['1m'] ? '1m' : gap < 4500 * INTERVAL_MS['15m'] ? '15m' : '4h'
    const [candles, funding] = await Promise.all([rest.candles(coin, interval, since), rest.funding(coin, since)])
    const missed = candles.filter(c => c.t >= since)
    const before = account.get().history.length
    book(replay(venue, market, missed, INTERVAL_MS[interval], funding.filter(f => f.time > since), id), true)
    const closed = account.get().history.length - before
    if (closed) say(`While you were away, ${closed} ${market.id} ${closed === 1 ? 'position' : 'positions'} closed. See History.`)
  }
  current.add(coin)
}

async function catchUpAll() {
  const since = account.get().seenAt
  const failed: string[] = []
  await Promise.all(COINS.filter(c => !current.has(c)).map(c => catchUp(c, since).catch(e => {
    console.error('replay failed', c, e)
    failed.push(marketOf(c).id)
  })))
  behind.set(failed)
  publish()
  if (failed.length) setTimeout(catchUpAll, 15_000)
}

let begun = false
export function startAccount() {
  if (begun) return
  begun = true
  const run = async () => {
    const s = read()
    account.set(s)
    venue = venueFrom(s)
    fundedHour = Math.floor(Date.now() / HOUR)
    behind.set(COINS.map(c => marketOf(c).id))
    await catchUpAll()
    access.set('ready')
    onMark(coin => {
      const ctx = ctxFor(coin)
      if (!ctx || !current.has(coin)) return
      const hour = Math.floor(ctx.now / HOUR)
      if (hour !== fundedHour) {
        fundedHour = hour
        for (const c of current) {
          const at = ctxFor(c)
          if (at) book(applyFunding(venue.state, ctxs[c].get()!.funding, at))
        }
      }
      const changed = book(onQuote(venue, ctx))
      if (venue.state.positions.size || changed) {
        publish({}, changed)
        riskCheck()
      } else if (Date.now() - savedAt > 5000) publish({}, false)
    })
    addEventListener('pagehide', () => publish())
  }
  const broken = (e: unknown) => {
    console.error(e)
    say('This browser could not open the practice account.', 'bad')
  }
  // the first tab holds the lock until it closes; the next one in line then takes over
  if (!navigator.locks) return void run().catch(broken)
  const waiting = setTimeout(() => {
    if (access.get() !== 'loading' || holding) return
    access.set('other-tab')
    try { account.set(read()) } catch (e) { broken(e) }
  }, 400)
  let holding = false
  void navigator.locks.request('kastrel-account', async () => {
    holding = true
    clearTimeout(waiting)
    await run().catch(broken)
    await new Promise(() => {})
  })
}

export type Result = { ok: true } | { ok: false; reason: string }
const no = (reason: string): Result => ({ ok: false, reason })

function ready(market: string): { ctx: Ctx } | { fail: Result } {
  if (access.get() === 'other-tab') return { fail: no('other_tab') }
  const coin = coinOf(market) as Coin
  const ctx = access.get() === 'ready' && current.has(coin) ? ctxFor(coin) : null
  return ctx ? { ctx } : { fail: no('no_price') }
}

export interface Ticket { market: string; side: Side; margin: number; leverage: number; stopLoss?: number; takeProfit?: number; by: 'user' | 'agent' }

/** Tries the order on a copy of the balance. Says why it would be refused, or null when it would go through. */
export function refusal(t: Ticket & { kind?: 'limit' | 'stop'; trigger?: number }): string | null {
  const r = ready(t.market)
  if ('fail' in r) return r.fail.ok ? null : r.fail.reason
  const s = newState()
  s.balances.set(ME, account.get().balance)
  const { by, kind, trigger, ...o } = t
  const e = kind ? place(s, { account: ME, ...o, kind, trigger: trigger ?? 0, placedBy: by }, r.ctx) : open(s, { account: ME, ...o, by }, r.ctx)
  return 'type' in e && e.type === 'rejected' ? e.reason : null
}

export function openPosition(t: Ticket): Result {
  const r = ready(t.market)
  if ('fail' in r) return r.fail
  const e = submitOpen(venue, { account: ME, ...t }, r.ctx)
  if (e.type === 'rejected') return no(e.reason)
  publish()
  return { ok: true }
}

export function placeOrder(t: Ticket & { kind: 'limit' | 'stop'; trigger: number }): Result {
  const r = ready(t.market)
  if ('fail' in r) return r.fail
  const { by, ...o } = t
  const e = submitPlace(venue, { account: ME, ...o, placedBy: by }, r.ctx)
  if ('type' in e) return no(e.type === 'rejected' ? e.reason : 'bad_order')
  publish()
  return { ok: true }
}

export function closePosition(positionId: string, by: 'user' | 'agent' = 'user', fraction = 1): Result {
  const p = account.get().positions.find(x => x.id === positionId)
  if (!p) return no('unknown_position')
  const r = ready(p.market)
  if ('fail' in r) return r.fail
  const e = submitClose(venue, ME, positionId, by, r.ctx, undefined, fraction)
  if (e.type === 'rejected') return no(e.reason)
  book([e])
  publish()
  return { ok: true }
}

export function cancelOrder(o: Order): Result {
  if (access.get() !== 'ready') return no('other_tab')
  submitCancel(venue, o.id, ME)
  publish()
  return { ok: true }
}

/** Replaces the stop, the target and the trail together: what is left out is removed. */
export function setStops(positionId: string, change: StopChange): Result {
  const p = account.get().positions.find(x => x.id === positionId)
  if (!p) return no('unknown_position')
  const r = ready(p.market)
  if ('fail' in r) return r.fail
  const bad = submitStops(venue, ME, positionId, change, r.ctx)
  if (bad) return no(bad)
  publish()
  return { ok: true }
}

export function moveOrder(o: Order, trigger: number): Result {
  const r = ready(o.market)
  if ('fail' in r) return r.fail
  const bad = submitMove(venue, ME, o.id, trigger, r.ctx)
  if (bad) return no(bad)
  publish()
  return { ok: true }
}
export function startOver(): Result {
  if (access.get() !== 'ready') return no('other_tab')
  const s = freshSnapshot(DEFAULT_RULES.startBalanceUsd, Date.now())
  account.set(s)
  venue = venueFrom(s)
  publish()
  return { ok: true }
}

export const journal = (row: Omit<JournalRow, 'at'>) => {
  if (access.get() === 'ready') publish({ journal: [{ at: Date.now(), ...row }, ...account.get().journal].slice(0, 200) })
}
