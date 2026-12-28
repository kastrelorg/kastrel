import { makeServerTools, type FilterEvidence } from '@kastrel/agent/server-tools'
import { ORDER_FIELDS, toolByName } from '@kastrel/agent/tools'
import { INTERVAL_MS, type Interval } from '@kastrel/market'
import { liquidationPrice } from '@kastrel/paper-engine'
import rates from '../../../../docs/backtest/base-rates.json'
import evidence from '../../../../docs/backtest/filter-evidence.json'
import { account, cancelOrder, closePosition, equityNow, markOf, setStops, type Result } from './account.ts'
import { addAlert } from './alerts.ts'
import { askUser, buildOrder, cursor, decide, drawMark, limits, log, pinNote, placeForAgent, row, wait, walletSeen, type Outcome } from './agent.ts'
import { INDICATORS, type IndicatorId } from './chart/indicators.ts'
import { coinOf, price, reasonText } from './format.ts'
import { calendar, ctxs, isCoin, rest, type Coin } from './live.ts'
import { board, clearAgent, comment, openNote, removeItem } from './marks.ts'
import { loadPositioning, type Positioning } from './positioning.ts'
import type { DrawInput, NoteInput, OrderInput, Point } from './read-chart.ts'
import { passed, type Rated, type Rating } from './verdict.ts'
import { bottomTab, indicators, keyOf, marketId, now, ticket, view, type BottomTab, type TicketForm } from './view.ts'

/*
 * Claude's hands in this browser. Every call is validated and authorized by decide() first, the same
 * check the rule-based reader goes through, and then happens on screen. What comes back is the truth
 * about what happened, also when it did not.
 */

export interface ToolResult { output: unknown; failed?: boolean }

const HOUR = 3_600_000
const coin = (market: string): Coin => {
  const c = coinOf(market)
  if (!isCoin(c)) throw new Error(`${market} is not a market here. Use BTC-PERP, ETH-PERP, SOL-PERP or HYPE-PERP.`)
  return c
}
const round = (x: number) => +x.toPrecision(6)

/** Every perpetual on Hyperliquid, for a look at a coin this app does not trade. */
let perps: { at: number; all: Awaited<ReturnType<typeof rest.contexts>> } | null = null
async function perp(market: string) {
  if (!perps || Date.now() - perps.at > 30_000) perps = { at: Date.now(), all: await rest.contexts() }
  const asked = coinOf(market)
  const name = [...perps.all.keys()].find(n => n.toUpperCase() === asked.toUpperCase())
  if (name) return { name, ...perps.all.get(name)! }
  // small coins are quoted by the thousand there: a price read off another chart has to be multiplied
  if (perps.all.has(`k${asked}`)) throw new Error(`Hyperliquid quotes ${asked} by the thousand. Ask for k${asked}-PERP; its prices are 1000 times those of one coin.`)
  throw new Error(`${market} does not trade on Hyperliquid, so there are no prices for it here.`)
}
const nameOf = async (market: string): Promise<string> => (isCoin(coinOf(market)) ? coinOf(market) : (await perp(market)).name)

let crowd: { at: number; data: Positioning } | null = null
async function bigAccounts(market: string) {
  if (!crowd || Date.now() - crowd.at > 300_000) crowd = { at: Date.now(), data: await loadPositioning() }
  const { data } = crowd
  const c = data.crowd.coins.find(x => x.coin === coin(market))
  if (!c) return { market, held: 'None of the accounts that were read hold this market.' }
  const side = (s: typeof c.long) => ({ usd: Math.round(s.size), accounts: s.accounts, averageLeverage: +s.leverage.toFixed(1), openPnl: Math.round(s.pnl) })
  return {
    market, readAt: new Date(data.asOf).toISOString(), accountsRead: data.read, long: side(c.long), short: side(c.short),
    liquidations: c.liquidations.filter(b => b.long || b.short).map(b => ({ percentAway: `${b.from * 100} to ${b.to * 100}`, longsBelowPriceUsd: Math.round(b.long), shortsAbovePriceUsd: Math.round(b.short) })),
  }
}

function accountReport() {
  const s = account.get()
  const equity = equityNow()
  const today = Math.floor(Date.now() / (24 * HOUR))
  const l = limits.get()
  return {
    practiceMoney: true,
    equity: equity === null ? 'unknown, a live price is missing' : +equity.toFixed(2),
    freeBalance: +s.balance.toFixed(2),
    realizedToday: +s.history.reduce((a, t) => (Math.floor(t.closedAt / (24 * HOUR)) === today ? a + t.net : a), 0).toFixed(2),
    positions: s.positions.map(p => ({
      id: p.id, market: p.market, side: p.side, leverage: p.leverage, sizeUsd: Math.round(p.qty * p.entry), margin: +p.margin.toFixed(2), entry: round(p.entry), mark: markOf(p.market) ?? null,
      liquidation: round(liquidationPrice(p.side, p.entry, p.qty, p.margin, p.leverage)), stopLoss: p.stopLoss ?? null, takeProfit: p.takeProfit ?? null, trailingPercent: p.trail === undefined ? null : +(p.trail * 100).toFixed(2),
      openedBy: p.openedBy, openedAt: new Date(p.openedAt).toISOString(),
    })),
    orders: s.orders.map(o => ({ id: o.id, market: o.market, side: o.side, kind: o.kind, price: o.trigger, margin: o.margin, leverage: o.leverage, stopLoss: o.stopLoss ?? null, takeProfit: o.takeProfit ?? null })),
    lastClosed: s.history.slice(0, 5).map(t => ({ market: t.market, side: t.side, leverage: t.leverage, entry: round(t.entry), exit: round(t.exit), net: +t.net.toFixed(2), closedBy: t.reason, openedBy: t.openedBy, closedAt: new Date(t.closedAt).toISOString() })),
    runIsOver: !!s.breach,
    yourLimits: { level: l.level, maxLeverage: l.maxLeverage, maxMarginPerTrade: l.maxMarginPerTrade, maxOpenPositions: l.maxOpenPositions, stopAfterDailyLoss: l.dailyLossStop },
  }
}

const notHere = async () => { throw new Error('not in this app') }

const POOL_ID = 'ETH-USDG'
/** The wallet code brings viem along, so the chart only loads it when somebody asks about the wallet. */
const walletCode = () => import('./wallet.ts')

async function walletReport() {
  const w = await walletCode()
  const m = await w.recall()
  if (!m?.wallet) {
    walletSeen.set(undefined)
    // a wallet that could not be read is not the same as no wallet
    if (!m && w.trouble.get()) throw new Error(`the wallet could not be read: ${w.trouble.get()}`)
    return { connected: !!m, wallet: 'none', next: m ? 'The user has to create a wallet on the Wallet page first.' : 'The user has to connect on the Wallet page first.' }
  }
  const usd = w.ethPrice()
  const holds = { ETH: w.whole(m.inside.ETH, 'ETH'), USDG: w.whole(m.inside.USDG, 'USDG') }
  walletSeen.set({ ownerSigns: true, agentEnabled: false, paused: false, pools: [{ id: POOL_ID, tokens: ['ETH', 'USDG'] }], balances: holds, capLeft: {} })
  return {
    connected: true, realMoney: true, holds, worthUsd: usd === null ? 'unknown, no live ETH price' : +(holds.ETH * usd + holds.USDG).toFixed(2),
    pools: [{ id: POOL_ID, tokens: ['ETH', 'USDG'], fee: 'set by the pool on every swap, and already in the quote the user sees', hyperliquidPrice: usd }],
    signing: 'The user signs every swap in their own wallet app.',
  }
}

const TOKEN_NAMES = ['ETH', 'USDG'] as const
async function offerSwap(input: Record<string, unknown>): Promise<Outcome> {
  const w = await walletCode()
  const m = w.me.get()
  if (!m?.wallet) return { ok: false, text: 'There is no wallet connected.' }
  const sell = TOKEN_NAMES.find(t => t === input.sell)
  if (!sell) return { ok: false, text: 'Only ETH and USDG can be swapped here.' }
  const a = w.amountOf(String(input.amount), sell, w.most(m, 'swap', sell))
  if ('why' in a) return { ok: false, text: a.why }
  let q: Awaited<ReturnType<typeof w.quote>>
  try {
    q = await w.quote(m, sell, a.amount, Math.min(input.max_slippage_bps as number, 100))
  } catch (e) {
    return { ok: false, text: `No price for that swap: ${w.plainly(e)}` }
  }
  const dear = w.tooDear(q.cost)
  if (dear) return { ok: false, text: dear }
  const buy = w.buys(sell)
  const what = `${w.show(q.amount, sell)} ${sell}`
  return askUser({
    tool: 'wallet_swap', input, title: `Swap ${what} for ${buy}`, text: input.reason as string, reason: 'owner_signs',
    facts: [['You get about', `${w.show(q.gets, buy)} ${buy}`], ['At least', `${w.show(q.atLeast, buy)} ${buy}`], ['Cost against Hyperliquid', `${(q.cost * 100).toFixed(2)}%`]],
    async go() {
      const now = w.me.get()
      if (now?.wallet !== m.wallet) return { ok: false, text: 'Another account is connected now, so I dropped that swap.' }
      const r = await w.swap(now, q)
      if ('got' in r) return { ok: true, text: `Swapped ${what} for ${w.show(r.got, buy)} ${buy} in your wallet.` }
      return { ok: false, text: r.why, ...(r.unsure && { told: `It was sent, and it is not known yet whether it went through. The app told the user: ${r.why} Do not offer it again before get_wallet shows what happened.` }) }
    },
  })
}

const reads = makeServerTools({
  async candles(market, interval, limit) {
    const name = await nameOf(market)
    const key = keyOf({ coin: name, interval })
    if (now.key === key && now.candles.length >= limit) return now.candles.slice(-limit)
    return (await rest.candles(name, interval, Date.now() - limit * INTERVAL_MS[interval])).slice(-limit)
  },
  async book(market, depth) {
    const b = await rest.book(await nameOf(market))
    return { bids: b.bids.slice(0, depth), asks: b.asks.slice(0, depth) }
  },
  async stats(market) {
    const name = coinOf(market)
    const c = isCoin(name) ? ctxs[name].get() : await perp(market)
    if (!c) throw new Error('no live price yet')
    return {
      ...(!isCoin(name) && { note: 'Not traded in this app: you can describe it, not build an order for it.' }), mark: c.mark, ...('mid' in c && { mid: c.mid }), index: c.oracle, change24hPercent: +((c.mark / c.prevDay - 1) * 100).toFixed(2),
      fundingPerHourPercent: +(c.funding * 100).toFixed(5), minutesToFunding: 60 - new Date().getUTCMinutes(),
      openInterestUsd: Math.round(c.openInterest * c.mark), volume24hUsd: Math.round(c.dayVolume),
    }
  },
  account: async () => accountReport(),
  wallet: walletReport,
  kolFeed: notHere,
  positioning: bigAccounts,
  async setAlert(_, a) {
    coin(a.market)
    const r = addAlert({ ...a, by: 'agent' })
    if (!r.ok) throw new Error(r.why)
    return { id: r.alert.id, rings: 'while the app is open in a tab' }
  },
  baseRates: rates as never,
  filterEvidence: evidence as FilterEvidence[],
  async calendar(from, to) {
    const c = calendar.get()
    if (c.state !== 'ready') throw new Error('the economic calendar did not load, so treat news as unknown')
    return c.events.filter(e => e.at >= from && e.at <= to)
  },
})

/** shared: the turn is about an analysis by somebody else. */
export async function runTool(name: string, input: Record<string, unknown>, here: () => boolean, shared = false): Promise<ToolResult> {
  const d = decide(name, input, shared)
  if (d.kind === 'deny') return { output: `Denied: ${d.reason}.`, failed: true }
  try {
    const { runs } = toolByName.get(name)!
    if (runs === 'server') return { output: await reads('me', name, input) }
    if (runs === 'client') return { output: await onScreen(name, input, here) }
    const o = await change(name, input, d.kind === 'ask' ? d.reason : null, here)
    return { output: o.told ?? o.text, failed: !o.ok }
  } catch (e) {
    return { output: `Failed: ${e instanceof Error ? e.message : String(e)}`, failed: true }
  }
}

// ---- what the user sees happen

const TABS: BottomTab[] = ['positions', 'history', 'journal']
const SIDES = ['long', 'short']
const TYPES = ['market', 'limit', 'stop']
const FIELD: Record<string, keyof TicketForm> = { 'order.side': 'side', 'order.type': 'type', 'order.margin': 'margin', 'order.leverage': 'leverage', 'order.price': 'price', 'order.tp': 'tp', 'order.sl': 'sl' }

async function onScreen(name: string, input: Record<string, unknown>, here: () => boolean): Promise<unknown> {
  const v = view.get()
  const market = marketId(v.coin)
  switch (name) {
    case 'switch_view': {
      const next = { coin: coin(input.market as string), interval: input.interval as Interval }
      if (keyOf(next) !== keyOf(v)) view.set(next)
      for (let i = 0; i < 60 && now.key !== keyOf(next) && here(); i++) await new Promise(r => setTimeout(r, 150))
      if (now.key !== keyOf(next)) throw new Error('the candles of that chart have not loaded yet')
      return { showing: `${marketId(next.coin)} on ${next.interval}`, lastPrice: now.candles.at(-1)?.c }
    }
    case 'point_at': {
      const target = input.target as string
      if (TABS.includes(target as BottomTab)) bottomTab.set(target as BottomTab)
      cursor.set({ target, at: input.at as Point | undefined, say: input.say as string | undefined })
      await wait(input.say ? 1600 : 800)
      return 'ok'
    }
    case 'draw_on_chart':
      return { id: (await drawMark(input as unknown as DrawInput, market, v.interval, here))?.id }
    case 'write_note': {
      const n = input as unknown as NoteInput
      if (n.reply_to) {
        const old = board.get().notes.find(x => x.id === n.reply_to)
        if (!old) throw new Error('that note is gone')
        comment(old.id, 'agent', n.text)
        openNote.set(old.id)
        return 'ok'
      }
      return { id: (await pinNote(n, market, v.interval, here))?.id }
    }
    case 'clear_drawings': {
      const ids = input.ids as string[] | undefined
      if (!ids) clearAgent(market, v.interval)
      const mine = [...board.get().marks, ...board.get().notes].filter(x => x.by === 'agent' && ids?.includes(x.id))
      for (const x of mine) removeItem(x.id)
      return ids ? `Removed ${mine.length} of ${ids.length}. Only your own can be removed.` : 'Removed yours from this chart. The user\'s own are untouched.'
    }
    case 'set_indicators': {
      const show = (input.show ?? []) as IndicatorId[]
      const hide = (input.hide ?? []) as IndicatorId[]
      indicators.update(on => INDICATORS.map(i => i.id).filter(id => (on.includes(id) || show.includes(id)) && !hide.includes(id)))
      return { shown: indicators.get() }
    }
    case 'type_in_field': {
      const field = input.field as string
      const value = (input.value as string).trim().toLowerCase()
      if (!ORDER_FIELDS.includes(field as never)) throw new Error('unknown field')
      if (field === 'order.side' && !SIDES.includes(value)) throw new Error('side is long or short')
      if (field === 'order.type' && !TYPES.includes(value)) throw new Error('type is market, limit or stop')
      cursor.set({ target: field })
      await wait(340)
      if (here()) ticket.update(t => ({ ...t, [FIELD[field]]: value }))
      return 'ok'
    }
    case 'rate_idea': {
      const r = input as unknown as Rating
      const c = isCoin(coinOf(r.market)) ? ctxs[coinOf(r.market) as Coin].get() : await perp(r.market).catch(e => void console.warn(e))
      const rated: Rated = { ...r, price: c?.mark }
      if (here()) row('verdict', r.reason, { rated })
      const gone = passed(rated)
      return { shown: true, price: c?.mark ?? 'unknown', ...(gone && { careful: `The card says that price is already past the ${gone} of the idea. Do not build an order on that level.` }) }
    }
    default:
      throw new Error(`${name} is not something this app can show`)
  }
}

// ---- what changes the account, each behind the user's approval

const from = (r: Result, done: string): Outcome => (r.ok ? { ok: true, text: done } : { ok: false, text: reasonText(r.reason) })

async function change(name: string, input: Record<string, unknown>, ask: string | null, here: () => boolean): Promise<Outcome> {
  if (name === 'propose_order') {
    const o = input as unknown as OrderInput
    coin(o.market)
    const bad = await buildOrder(o, here)
    if (bad) return { ok: false, text: `The app would refuse this order: ${bad}` }
    if (!here()) return { ok: false, text: 'The user stopped this.' }
    log.update(l => l.map(x => (x.rated?.market === o.market ? { ...x, rated: { ...x.rated, built: true } } : x)))
    return ask === null ? placeForAgent(o) : askUser({ tool: name, input: o, order: o, title: '', text: o.thesis, reason: ask, go: mine => placeForAgent(mine ?? o) })
  }
  if (name === 'wallet_swap') return offerSwap(input)
  const why = input.reason as string
  const plan = (title: string, go: () => Outcome): Promise<Outcome> | Outcome => (ask === null ? go() : askUser({ tool: name, input, title, text: why, reason: ask, go }))
  if (name === 'cancel_order') {
    const o = account.get().orders.find(x => x.id === input.order_id)
    if (!o) return { ok: false, text: 'That order is already gone.' }
    return plan(`Cancel the ${o.kind} ${o.side} on ${o.market} at ${price(o.market, o.trigger)}`, () => from(cancelOrder(o), `Cancelled the ${o.kind} order on ${o.market}.`))
  }
  const p = account.get().positions.find(x => x.id === input.position_id)
  if (!p) return { ok: false, text: reasonText('unknown_position') }
  if (name === 'close_position') {
    const share = input.fraction as number
    const what = `${share < 1 ? `${Math.round(share * 100)}% of ` : ''}the ${p.side} on ${p.market}`
    return plan(`Close ${what}`, () => from(closePosition(p.id, 'agent', share), `Closed ${what}.`))
  }
  if (name === 'set_stop') {
    const stop = input.stop_loss as number
    return plan(`Move the stop of the ${p.side} on ${p.market} to ${price(p.market, stop)}${p.trail === undefined ? '' : ', and stop trailing it'}`, () => from(setStops(p.id, { stopLoss: stop, takeProfit: p.takeProfit }), `Stop at ${price(p.market, stop)}.`))
  }
  return { ok: false, text: `${name} is not something this app can do.` }
}

/** What the panel says while a read runs. */
export const DOING: Record<string, string> = {
  get_market: 'Checking the market', get_candles: 'Loading candles', get_orderbook: 'Reading the order book', detect_structure: 'Looking for structure', get_indicators: 'Checking the indicators',
  get_calendar: 'Checking the news', get_account: 'Looking at your account', get_wallet: 'Looking at your wallet', wallet_swap: 'Getting a price', get_positioning: 'Checking the big accounts', set_alert: 'Setting an alert', switch_view: 'Opening the chart', set_indicators: 'Changing the indicators',
  rate_idea: 'Making up its mind',
}
