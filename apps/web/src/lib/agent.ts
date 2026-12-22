import { authorize, DEFAULT_LIMITS, type AccountView, type Decision, type Limits, type WalletView } from '@kastrel/agent/policy'
import { toolByName } from '@kastrel/agent/tools'
import { validate } from '@kastrel/agent/validate'
import { DEFAULT_RULES } from '@kastrel/campaign'
import { highImpactNear, INTERVAL_MS, type Interval } from '@kastrel/market'
import { BIG_CAPS } from '@kastrel/paper-engine'
import rates from '../../../../docs/backtest/base-rates.json'
import { access, account, equityNow, journal, markOf, openPosition, placeOrder, refusal, type Ticket } from './account.ts'
import type { Intent } from './chat.ts'
import { INDICATORS, type IndicatorId } from './chart/indicators.ts'
import { duration, price, reasonText, signedUsd, usd } from './format.ts'
import { calendar, type Coin } from './live.ts'
import { addMark, addNote, board, clearAgent, comment, openNote, removeItem, standing, type Mark, type Note } from './marks.ts'
import { FIB_BASIS, fibSteps, readChart, type DrawInput, type NoteInput, type OrderInput, type Point, type Step } from './read-chart.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'
import { indicators, keyOf, marketId, now, ticket, view } from './view.ts'

/*
 * Kastrel in the browser: what it may do, what it is doing, and the read it makes by rule. Every step
 * goes through the same two checks as on the server, validate and then authorize, lands in the
 * journal, and only then happens on screen. The chat with Claude (claude.ts) uses the same doors.
 */

export interface LogRow { id: number; kind: 'user' | 'say' | 'act' | 'note' | 'stop'; text: string; noteId?: string }

/** text is for the user; told is for Claude, when it needs to hear it differently */
export interface Outcome { ok: boolean; text: string; told?: string }

export interface Approval {
  tool: string
  input: object
  /** a new order, which the chart and the card draw in full */
  order?: OrderInput
  /** what is about to happen, for anything that is not a new order */
  title: string
  /** the app's own numbers about it, never the model's */
  facts?: [name: string, value: string][]
  text: string
  /** why it has to ask */
  reason: string
  go(): Outcome | Promise<Outcome>
  madeAt: number
}

const TOP_LEVEL = 2
const APPROVAL_MS = 120_000
const LIMITS_KEY = 'kastrel.agent.v1'

export const limits = signal<Limits>(DEFAULT_LIMITS)
export const log = signal<LogRow[]>([])
export const busy = signal(false)
/** what it is busy with, for the line under the log */
export const doing = signal<string | null>(null)
export const helpOpen = signal(false)
export const approval = signal<Approval | null>(null)
/** the user's wallet as last read from the chain; the code that reads it loads only when it is needed */
export const walletSeen = signal<WalletView | undefined>(undefined)
/** where the agent's cursor is: a chart point, or a part of the screen tagged data-agent-target */
export const cursor = signal<{ target: string; at?: Point; say?: string } | null>(null)

let rowId = 0
export function row(kind: LogRow['kind'], text: string, noteId?: string): number {
  const id = ++rowId
  log.update(l => [...l, { id, kind, text, noteId }].slice(-80))
  return id
}
export const appendTo = (id: number, more: string) => log.update(l => l.map(r => (r.id === id ? { ...r, text: r.text + more } : r)))
export const wait = (ms: number) => new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? Math.min(ms, 120) : ms))

export function loadLimits() {
  try {
    const s = JSON.parse(saved(LIMITS_KEY) ?? '{}') as Partial<Pick<Limits, 'level' | 'killSwitch'>>
    limits.set({ ...DEFAULT_LIMITS, level: Math.min(s.level ?? TOP_LEVEL, TOP_LEVEL) as Limits['level'], killSwitch: s.killSwitch ?? false })
  } catch (e) {
    // unreadable settings must never mean more freedom than the user gave
    console.error(e)
    limits.set({ ...DEFAULT_LIMITS, level: 0 })
  }
}

export function setLimits(change: Partial<Pick<Limits, 'level' | 'killSwitch'>>) {
  limits.update(l => ({ ...l, ...change }))
  const { level, killSwitch } = limits.get()
  localStorage.setItem(LIMITS_KEY, JSON.stringify({ level, killSwitch }))
  if (change.killSwitch) {
    stopRun()
    row('stop', 'Stopped. I will not draw, type or propose anything until you turn me back on. Your open positions are untouched.')
  }
}

// ---- one thing at a time

let run = 0
/** a read belongs to the chart it was made on; a chat goes on when the user looks at another one */
let reading = false
let onStop: (() => void) | null = null

/** Takes the floor. here() turns false the moment anything else does, and nothing may happen on screen after that. */
export function startTurn(stopped?: () => void): { here(): boolean; end(): void } {
  stopRun()
  const mine = run
  onStop = stopped ?? null
  busy.set(true)
  const here = () => mine === run
  return {
    here,
    end() {
      if (!here()) return
      onStop = null
      reading = false
      busy.set(false)
      doing.set(null)
      cursor.set(null)
    },
  }
}

export function stopRun() {
  run++
  reading = false
  const stop = onStop
  onStop = null
  stop?.()
  settle({ ok: false, text: '', told: 'Not approved: the user moved on.' })
  busy.set(false)
  doing.set(null)
  cursor.set(null)
}

export const stopRead = () => {
  if (reading) stopRun()
}

// ---- what it may do

function accountView(): AccountView {
  const s = account.get()
  const today = Math.floor(Date.now() / 86_400_000)
  const cal = calendar.get()
  const near = highImpactNear(cal.events, Date.now())
  return {
    positions: s.positions.map(p => ({ id: p.id, market: p.market, side: p.side, stopLoss: p.stopLoss })),
    orders: s.orders.map(o => ({ id: o.id, market: o.market })),
    realizedToday: s.history.reduce((a, t) => (Math.floor(t.closedAt / 86_400_000) === today ? a + t.net : a), 0),
    // with no calendar there is no way to know a release is near, so act as if one is
    eventGuard: near ? { release: near.title, at: near.at } : cal.state === 'ready' ? undefined : { release: 'unknown, the calendar did not load', at: Date.now() },
    wallet: walletSeen.get(),
  }
}

const WHY: Record<string, string> = {
  needs_approval: 'Nothing happens until you approve.',
  loosens_stop: 'This moves the stop further away, so you can lose more.',
  below_confidence_threshold: 'My confidence is under 70%, so I ask first.',
  high_impact_event: 'A high-impact US release is close, or the calendar did not load.',
  market_not_allowed: 'This market is not on my list.',
  leverage_over_limit: 'That is over my leverage limit.',
  margin_over_limit: 'That is over my margin limit.',
  too_many_positions: 'Three open positions is my limit.',
  daily_loss_stop: 'The account lost enough today that I stop opening trades.',
  owner_signs: 'Real money, from your own wallet. After you approve, your wallet app asks you to sign.',
  no_wallet: 'There is no wallet connected. Open the Wallet page first.',
  over_balance: 'That is more than your wallet holds.',
}
const whyText = (code: string) => WHY[code] ?? reasonText(code)
const plain = (input: object) => JSON.parse(JSON.stringify(input)) as Record<string, unknown>

export function decide(name: string, input: object): Decision {
  const tool = toolByName.get(name)!
  const x = plain(input)
  const errors = validate(tool.input_schema, x)
  const d: Decision = errors.length ? { kind: 'deny', reason: errors[0] } : authorize(tool, x, limits.get(), accountView())
  journal({ tool: name, input: JSON.stringify(x), decision: d.kind === 'allow' ? 'allowed' : d.kind === 'ask' ? 'asked' : 'denied', why: d.kind === 'allow' ? '' : d.reason })
  return d
}

// ---- asking the user

let waiting: ((o: Outcome) => void) | null = null

/** Every way a card goes away ends here, so whoever asked always gets an answer. */
function settle(o: Outcome) {
  const done = waiting
  waiting = null
  approval.set(null)
  done?.(o)
}

export function askUser(a: Omit<Approval, 'madeAt'>): Promise<Outcome> {
  settle({ ok: false, text: '', told: 'Replaced by a newer plan before the user answered.' })
  return new Promise(done => {
    waiting = done
    doing.set(null)
    cursor.set(null)
    approval.set({ ...a, reason: whyText(a.reason), madeAt: Date.now() })
  })
}

export async function answerApproval(yes: boolean) {
  const a = approval.get()
  if (!a) return
  const input = JSON.stringify(plain(a.input))
  if (!yes) {
    journal({ tool: a.tool, input, decision: 'declined', why: 'user' })
    return settle({ ok: false, text: 'Understood, I leave it.', told: 'The user declined.' })
  }
  if (Date.now() - a.madeAt > APPROVAL_MS) return settle({ ok: false, text: 'That plan is more than two minutes old and price has moved. Ask for a new read.', told: 'The user approved, but the plan was more than two minutes old, so nothing was done. Check price again before you offer a new one.' })
  // the world may have changed since the proposal, so the policy is asked again
  const again = authorize(toolByName.get(a.tool)!, plain(a.input), limits.get(), accountView())
  if (again.kind === 'deny') return settle({ ok: false, text: `I cannot do it any more. ${whyText(again.reason)}`, told: `Denied after approval: ${again.reason}.` })
  journal({ tool: a.tool, input, decision: 'approved', why: 'user' })
  // off the screen before it starts: a second tap must not start it twice, and nothing may answer for it
  const done = waiting
  waiting = null
  approval.set(null)
  let o: Outcome
  try {
    const going = a.go()
    if (going instanceof Promise) doing.set('Waiting for your wallet')
    o = await going
  } catch (e) {
    console.error(e)
    o = { ok: false, text: 'That did not work, and I cannot tell how far it got. Check before you try again.', told: 'It broke off halfway, and it is not known how far it got. The app told the user to check first.' }
  }
  // said here and not by the asker: real money may have moved after the user stopped listening
  if (o.ok) row('act', o.text)
  else if (a.tool === 'wallet_swap') {
    row('say', o.text)
    o = { ...o, told: o.told ?? `It did not happen. The app already told the user why: ${o.text}` }
  }
  done?.(o)
}

/** The plan is already in the ticket, so an order sent from there settles it: approving it as well would open it twice. */
export function placedByHand(market: string) {
  const a = approval.get()
  if (a?.order?.market !== market) return
  journal({ tool: a.tool, input: JSON.stringify(plain(a.input)), decision: 'declined', why: 'placed_by_hand' })
  settle({ ok: false, text: 'You sent an order yourself, so I dropped my plan.', told: 'The user sent an order for this market from the ticket themselves. Do not offer it again.' })
}

// ---- orders

const asTicket = (o: OrderInput): Ticket & { kind?: 'limit' | 'stop'; trigger?: number } =>
  ({ market: o.market, side: o.side, margin: o.margin, leverage: o.leverage, stopLoss: o.stop_loss, takeProfit: o.take_profit, by: 'agent', ...(o.type !== 'market' && { kind: o.type, trigger: o.price ?? 0 }) })

const lineOf = (o: OrderInput) =>
  `${o.side === 'long' ? 'Long' : 'Short'} ${o.market}${o.type === 'market' ? '' : ` with a ${o.type} order at ${price(o.market, o.price ?? 0)}`}, ${usd(o.margin, 0)} at ${o.leverage}x, stop ${price(o.market, o.stop_loss)}${o.take_profit === undefined ? '' : `, target ${price(o.market, o.take_profit)}`}`

/** Fills in the ticket where the user can see it. Returns what is wrong with the order, before anyone is asked to approve it. */
export async function buildOrder(o: OrderInput, here: () => boolean): Promise<string | null> {
  const bad = refusal(asTicket(o))
  if (bad) return reasonText(bad)
  const fields: [string, Partial<ReturnType<typeof ticket.get>>][] = [
    ['order.side', { side: o.side, type: o.type }], ...(o.type === 'market' ? [] : [['order.price', { price: String(o.price) }] as [string, { price: string }]]),
    ['order.margin', { margin: String(o.margin) }], ['order.leverage', { leverage: String(o.leverage) }],
    ['order.sl', { sl: String(o.stop_loss) }], ['order.tp', { tp: o.take_profit === undefined ? '' : String(o.take_profit) }],
  ]
  view.update(v => (marketId(v.coin) === o.market ? v : { ...v, coin: o.market.replace('-PERP', '') as Coin }))
  for (const [field, change] of fields) {
    cursor.set({ target: field })
    await wait(340)
    if (!here()) return null
    ticket.update(t => ({ ...t, ...change }))
  }
  return null
}

export function placeForAgent(o: OrderInput): Outcome {
  const { kind, trigger, ...t } = asTicket(o)
  const r = kind ? placeOrder({ ...t, kind, trigger: trigger! }) : openPosition(t)
  if (!r.ok) return { ok: false, text: `The order was refused. ${reasonText(r.reason)}` }
  return { ok: true, text: kind ? `Placed a ${kind} order for ${o.market} at ${price(o.market, trigger!)}.` : `Opened ${o.side} ${o.market} with your practice balance.` }
}

async function propose(o: OrderInput, d: Decision, here: () => boolean) {
  if (d.kind === 'deny') return void row('say', `I would look at this: ${lineOf(o)}. I am not placing it. ${whyText(d.reason)}`)
  const bad = await buildOrder(o, here)
  if (!here()) return
  if (bad) return void row('say', `There was a setup here, but price has moved past it. ${bad} So no order from me.`)
  row('act', `Built an order and stopped for you: ${lineOf(o)}`)
  // the read ends here; the card stays until it is answered
  void askUser({ tool: 'propose_order', input: o, order: o, title: '', text: o.thesis, reason: d.kind === 'ask' ? d.reason : 'needs_approval', go: () => placeForAgent(o) })
    .then(r => { if (!r.ok && r.text) row('say', r.text) })
}

// ---- marks on the chart

/** One line for all the drawings of a read, instead of one line each. */
let drew: number | null = null
function logDrawing(what: string) {
  if (drew !== null && log.get().at(-1)?.id === drew) return appendTo(drew, `, ${what}`)
  drew = row('act', `Drew ${what}`)
}

export async function drawMark(i: DrawInput, market: string, interval: string, here: () => boolean): Promise<Mark | null> {
  cursor.set({ target: 'chart', at: i.points.at(-1) })
  await wait(420)
  if (!here()) return null
  const m = addMark('agent', market, interval, i)
  logDrawing(i.label)
  await wait(260)
  return m
}

export async function pinNote(i: NoteInput, market: string, interval: string, here: () => boolean): Promise<Note | null> {
  cursor.set({ target: 'chart', at: i.at })
  await wait(380)
  if (!here()) return null
  const n = addNote('agent', market, interval, i)
  row('note', i.title, n.id)
  // open while it is being written, then folded back to its pin so the candles stay readable
  openNote.set(n.id)
  await wait(1700)
  if (openNote.get() === n.id) openNote.set(null)
  return n
}

// ---- the read by rule

/** Reads the chart the user is looking at, and leaves the read on it. */
export const readNow = () => play(v => {
  const l = limits.get()
  if (l.level >= 1) clearAgent(marketId(v.coin), v.interval)
  return readChart({
    market: BIG_CAPS[v.coin], interval: v.interval, barMs: INTERVAL_MS[v.interval], candles: now.candles, rates,
    events: calendar.get().events, now: Date.now(), price: markOf(marketId(v.coin)), equity: equityNow() ?? account.get().balance,
    maxMargin: l.maxMarginPerTrade, maxLeverage: l.maxLeverage,
  })
}, () => {
  if (calendar.get().state === 'error') row('say', 'The economic calendar did not load, so I cannot see whether news is near. Check it yourself before trading.')
})

const drawFib = () => play(v => {
  if (limits.get().level < 1) row('say', 'I may only talk right now, so I will say it instead of drawing it.')
  // a second fib replaces the first, unless the user wrote under its note
  const { marks, notes } = board.get()
  const old = (x: { basis: string; by: string; market: string; interval: string }) => x.basis === FIB_BASIS && x.by === 'agent' && x.market === marketId(v.coin) && x.interval === v.interval
  for (const x of [...marks.filter(old), ...notes.filter(n => old(n) && !n.comments.some(c => c.by === 'user'))]) removeItem(x.id)
  return fibSteps({ market: BIG_CAPS[v.coin], interval: v.interval, barMs: INTERVAL_MS[v.interval], candles: now.candles, now: Date.now() })
})

/** Performs steps one by one on the chart in view, and stops the moment the user looks elsewhere. */
async function play(make: (v: { coin: Coin; interval: Interval }) => Step[], after?: () => void): Promise<void> {
  if (busy.get()) return void row('say', 'One moment, I am still on the last one.')
  if (limits.get().killSwitch) return void row('stop', 'I am stopped. Turn me back on first.')
  if (access.get() === 'other-tab') return void row('say', 'Trading is open in another tab, so I only work there.')
  const v = view.get()
  if (now.key !== keyOf(v) || !now.candles.length) return void row('say', 'The candles are still loading. Try again in a moment.')

  const turn = startTurn()
  reading = true
  drew = null
  const here = () => turn.here() && keyOf(view.get()) === keyOf(v)
  try {
    for (const step of make(v)) {
      await perform(step, marketId(v.coin), v.interval, here)
      if (!here()) return
    }
    after?.()
  } finally {
    turn.end()
  }
}

async function perform(step: Step, market: string, interval: string, here: () => boolean): Promise<unknown> {
  if (step.tool === 'say') {
    row('say', step.text)
    return wait(450)
  }
  const d = decide(step.tool, step.input)
  if (step.tool === 'propose_order') return propose(step.input, d, here)
  if (step.tool === 'draw_on_chart') return d.kind === 'allow' && drawMark(step.input, market, interval, here)
  // at level 0 I may not touch the chart, so the note is said instead of pinned
  return d.kind === 'allow' ? pinNote(step.input, market, interval, here) : row('say', `${step.input.title}. ${step.input.text}`)
}

/** A reply under a note. Under Kastrel's own notes it answers with where the note stands now. */
export function replyToNote(n: Note, text: string) {
  const clean = text.trim()
  if (!clean) return
  comment(n.id, 'user', clean)
  const last = now.candles.at(-1)?.c
  if (n.by !== 'agent' || limits.get().killSwitch || last === undefined || now.key.split(':')[0] !== n.market.replace('-PERP', '')) return
  const input = { at: n.at, title: n.title, text: standing(n, last).slice(0, 280), basis: 'manual', reply_to: n.id }
  if (decide('write_note', input).kind === 'allow') setTimeout(() => comment(n.id, 'agent', input.text), 500)
}

// ---- answers by rule: plain commands, and everything when Claude cannot be reached

export function answer(i: Intent) {
  switch (i.kind) {
    case 'help': return helpOpen.set(true)
    case 'read': return void readNow()
    case 'fib': return void drawFib()
    case 'go': return void go(i.coin, i.interval, i.read)
    case 'wrong': return sayStanding()
    case 'news': return sayNews()
    case 'account': return sayAccount()
    case 'last': return sayLastTrade()
    case 'explain': return void row('say', `${i.name}. ${i.text}`)
    case 'indicator': return toggle(i.id, i.on)
    case 'clear': {
      const v = view.get()
      clearAgent(marketId(v.coin), v.interval)
      return void row('say', 'I took my drawings and notes off this chart. Yours are still there, and so are notes you replied to.')
    }
    case 'order': return void row('say', 'Use the ticket on the right for an order, or ask me to read the chart: if there is a setup, I fill in an order for you to approve.')
    default: return void row('say', 'I did not get that. Open Help to see what to ask.')
  }
}

function toggle(id: IndicatorId, on: boolean) {
  const { name, hint, pane } = INDICATORS.find(x => x.id === id)!
  const shown = indicators.get()
  if (shown.includes(id) === on) return void row('say', `${name} is already ${on ? 'on' : 'off'}.`)
  indicators.set(on ? [...shown, id] : shown.filter(x => x !== id))
  row('say', on ? `${name} is on${pane === 'own' ? ', under the candles' : ''}. ${hint}` : `${name} is off.`)
}

async function go(coin: Coin | undefined, interval: Interval | undefined, read: boolean) {
  const v = view.get()
  const next = { coin: coin ?? v.coin, interval: interval ?? v.interval }
  const name = `${marketId(next.coin)} on ${next.interval.replace('d', 'D')}`
  if (keyOf(next) === keyOf(v)) return read ? readNow() : void row('say', `You are already looking at ${name}.`)
  view.set(next)
  row('say', `Opened ${name}.`)
  if (!read) return
  // the new chart has to load its candles first
  for (let i = 0; i < 60 && now.key !== keyOf(next) && keyOf(view.get()) === keyOf(next); i++) await new Promise(r => setTimeout(r, 150))
  if (keyOf(view.get()) === keyOf(next)) await readNow()
}

function sayStanding() {
  const v = view.get()
  const notes = board.get().notes.filter(n => n.by === 'agent' && n.market === marketId(v.coin) && n.interval === v.interval)
  const last = now.candles.at(-1)?.c
  if (!notes.length || last === undefined) return void row('say', 'I have no notes on this chart yet. Ask me to read it first.')
  for (const n of notes) row('note', `${n.title}: ${standing(n, last)}`, n.id)
}

function sayNews() {
  const c = calendar.get()
  if (c.state !== 'ready') return void row('say', c.state === 'error' ? 'The calendar did not load. Reload the page to try again.' : 'The calendar is still loading.')
  const next = c.events.filter(e => e.country === 'USD' && e.at > Date.now()).slice(0, 3)
  if (!next.length) return void row('say', 'No more US releases of medium or high impact this week. The feed only covers the current week.')
  for (const e of next) row('say', `${e.title} in ${duration(e.at - Date.now())}, ${e.impact} impact${e.forecast ? `, forecast ${e.forecast.raw}` : ''}${e.previous ? `, previous ${e.previous.raw}` : ''}.`)
}

function sayAccount() {
  const s = account.get()
  const eq = equityNow()
  if (eq === null) return void row('say', 'I am missing a live price for one of your positions, so I will not guess your equity.')
  const peak = Math.max(s.watch?.peak ?? eq, eq)
  const day = s.watch?.dayOpen ?? eq
  const { maxDrawdown, maxDailyLoss } = DEFAULT_RULES.risk
  row('say', `Equity ${usd(eq)}, ${s.positions.length} open. You can lose ${usd(Math.max(0, eq - day * (1 - maxDailyLoss)), 0)} more today, or ${usd(Math.max(0, eq - peak * (1 - maxDrawdown)), 0)} from here in total, before the run ends.`)
}

function sayLastTrade() {
  const t = account.get().history[0]
  if (!t) return void row('say', 'You have not closed a trade yet.')
  const held = duration(t.closedAt - t.openedAt)
  row('say', `${t.side === 'long' ? 'Long' : 'Short'} ${t.market} at ${t.leverage}x, held ${held}, ended ${signedUsd(t.net)}. Fees were ${usd(t.fees)} of that.${t.reason === 'liquidation' ? ' It was liquidated: a stop inside the liquidation price would have kept part of the margin.' : t.net < 0 && t.reason === 'user' ? ' You closed it by hand at a loss. Was that the plan when you opened it?' : ''}`)
}

const MET = 'kastrel.met'
/** One read on the first visit, so the chart is never empty for someone new. */
export function greet() {
  if (saved(MET)) return
  localStorage.setItem(MET, '1')
  row('say', 'Hi, I am Kastrel. I read the chart with you and leave my notes on it. New to this? Open Help above.')
  void readNow()
}
