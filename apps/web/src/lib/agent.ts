import { authorize, DEFAULT_LIMITS, type AccountView, type Decision, type Limits } from '@kestrel/agent/policy'
import { toolByName } from '@kestrel/agent/tools'
import { validate } from '@kestrel/agent/validate'
import { DEFAULT_RULES } from '@kestrel/campaign'
import { highImpactNear, INTERVAL_MS, type Interval } from '@kestrel/market'
import { BIG_CAPS } from '@kestrel/paper-engine'
import rates from '../../../../docs/backtest/base-rates.json'
import { access, account, equityNow, journal, openPosition } from './account.ts'
import { duration, price, reasonText, signedUsd, usd } from './format.ts'
import { INDICATORS, type IndicatorId } from './chart/indicators.ts'
import { understand } from './chat.ts'
import { calendar, type Coin } from './live.ts'
import { addMark, addNote, board, clearAgent, comment, openNote, removeItem, standing, type Note } from './marks.ts'
import { FIB_BASIS, fibSteps, readChart, type OrderInput, type Point, type Step } from './read-chart.ts'
import { signal } from './signal.ts'
import { indicators, keyOf, marketId, now, ticket, view } from './view.ts'

/*
 * Kestrel in the browser. Each step of a read goes through the same two checks as on the server,
 * validate and then authorize, lands in the journal, and only then happens on screen.
 */

export interface LogRow { id: number; kind: 'user' | 'say' | 'act' | 'note' | 'stop'; text: string; noteId?: string }
export interface Approval { input: OrderInput; reason: string; madeAt: number }

/** What the user can allow here. Level 3, orders without a tap, exists in the policy but not in this preview. */
export const MAY = [
  { name: 'Only talk', does: 'Answers here and leaves your chart alone.', line: 'Only talks, draws nothing.' },
  { name: 'Draw', does: 'Also marks levels and pins notes on your chart.', line: 'Draws, but never builds orders.' },
  { name: 'Suggest orders', does: 'Also fills in an order. You approve every single one.', line: 'Asks you before every order.' },
]
const TOP_LEVEL = 2
const APPROVAL_MS = 120_000
const LIMITS_KEY = 'kestrel.agent.v1'

export const limits = signal<Limits>(DEFAULT_LIMITS)
export const log = signal<LogRow[]>([])
export const busy = signal(false)
export const helpOpen = signal(false)
export const approval = signal<Approval | null>(null)
/** where the agent's cursor is: a chart point, or a part of the screen tagged data-agent-target */
export const cursor = signal<{ target: string; at?: Point } | null>(null)

let rowId = 0
let run = 0
const row = (kind: LogRow['kind'], text: string, noteId?: string) => log.update(l => [...l, { id: ++rowId, kind, text, noteId }].slice(-80))
const wait = (ms: number) => new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? Math.min(ms, 120) : ms))

export function loadLimits() {
  try {
    const s = JSON.parse(localStorage.getItem(LIMITS_KEY) ?? '{}') as Partial<Pick<Limits, 'level' | 'killSwitch'>>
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
    approval.set(null)
    row('stop', 'Stopped. I will not draw, type or propose anything until you turn me back on. Your open positions are untouched.')
  }
}

export function stopRun() {
  run++
  busy.set(false)
  cursor.set(null)
}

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
  }
}

const WHY: Record<string, string> = {
  needs_approval: 'You approve every order.',
  below_confidence_threshold: 'My confidence is under 70%, so I ask first.',
  high_impact_event: 'A high-impact US release is close, or the calendar did not load.',
  market_not_allowed: 'This market is not on my list.',
  leverage_over_limit: 'That is over my leverage limit.',
  margin_over_limit: 'That is over my margin limit.',
  too_many_positions: 'Three open positions is my limit.',
  daily_loss_stop: 'The account lost enough today that I stop opening trades.',
}
const whyText = (code: string) => WHY[code] ?? reasonText(code)

function decide(name: string, input: object): Decision {
  const tool = toolByName.get(name)!
  const plain = JSON.parse(JSON.stringify(input)) as Record<string, unknown>
  const errors = validate(tool.input_schema, plain)
  const d: Decision = errors.length ? { kind: 'deny', reason: errors[0] } : authorize(tool, plain, limits.get(), accountView())
  journal({ tool: name, input: JSON.stringify(plain), decision: d.kind === 'allow' ? 'allowed' : d.kind === 'ask' ? 'asked' : 'denied', why: d.kind === 'allow' ? '' : d.reason })
  return d
}

/** Reads the chart the user is looking at, and leaves the read on it. */
export const readNow = () => play(v => {
  const l = limits.get()
  if (l.level >= 1) clearAgent(marketId(v.coin), v.interval)
  return readChart({
    market: BIG_CAPS[v.coin], interval: v.interval, barMs: INTERVAL_MS[v.interval], candles: now.candles, rates,
    events: calendar.get().events, now: Date.now(), equity: equityNow() ?? account.get().balance,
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
async function play(make: (v: { coin: Coin; interval: Interval }) => Step[], after?: () => void) {
  if (busy.get()) return row('say', 'One moment, I am still on the last one.')
  if (limits.get().killSwitch) return row('stop', 'I am stopped. Turn me back on first.')
  if (access.get() === 'other-tab') return row('say', 'Trading is open in another tab, so I only work there.')
  const v = view.get()
  if (now.key !== keyOf(v) || !now.candles.length) return row('say', 'The candles are still loading. Try again in a moment.')

  const mine = ++run
  const here = () => mine === run && keyOf(view.get()) === keyOf(v)
  busy.set(true)
  approval.set(null)
  drew = null
  try {
    for (const step of make(v)) {
      await perform(step, marketId(v.coin), v.interval, here)
      if (!here()) return
    }
    after?.()
  } finally {
    if (mine === run) {
      busy.set(false)
      cursor.set(null)
    }
  }
}

/** One line for all the drawings of a read, instead of one line each. */
let drew: number | null = null
function logDrawing(what: string) {
  if (drew !== null && log.get().some(r => r.id === drew)) return log.update(l => l.map(r => (r.id === drew ? { ...r, text: `${r.text}, ${what}` } : r)))
  row('act', `Drew ${what}`)
  drew = rowId
}

async function perform(step: Step, market: string, interval: string, here: () => boolean) {
  if (step.tool === 'say') {
    row('say', step.text)
    return wait(450)
  }
  const d = decide(step.tool, step.input)
  if (step.tool === 'draw_on_chart') {
    if (d.kind !== 'allow') return
    const i = step.input
    cursor.set({ target: 'chart', at: i.points.at(-1) })
    await wait(420)
    if (!here()) return
    addMark('agent', market, interval, i)
    logDrawing(i.label)
    return wait(260)
  }
  if (step.tool === 'write_note') {
    const i = step.input
    // at level 0 I may not touch the chart, so the note is said instead of pinned
    if (d.kind !== 'allow') return row('say', `${i.title}. ${i.text}`)
    cursor.set({ target: 'chart', at: i.at })
    await wait(380)
    if (!here()) return
    const n = addNote('agent', market, interval, i)
    row('note', i.title, n.id)
    // open while it is being written, then folded back to its pin so the candles stay readable
    openNote.set(n.id)
    await wait(1700)
    if (openNote.get() === n.id) openNote.set(null)
    return
  }
  await propose(step.input, d, here)
}

async function propose(o: OrderInput, d: Decision, here: () => boolean) {
  const line = `${o.side === 'long' ? 'Long' : 'Short'} ${o.market}, ${usd(o.margin, 0)} at ${o.leverage}x, stop ${price(o.market, o.stop_loss)}, target ${price(o.market, o.take_profit)}`
  if (d.kind === 'deny') return row('say', `I would look at this: ${line}. I am not placing it. ${whyText(d.reason)}`)
  const fields: [string, Partial<ReturnType<typeof ticket.get>>][] = [
    ['order.side', { side: o.side, type: 'market' }], ['order.margin', { margin: String(o.margin) }], ['order.leverage', { leverage: String(o.leverage) }],
    ['order.sl', { sl: String(o.stop_loss) }], ['order.tp', { tp: String(o.take_profit) }],
  ]
  for (const [field, change] of fields) {
    cursor.set({ target: field })
    await wait(340)
    if (!here()) return
    ticket.update(t => ({ ...t, ...change }))
  }
  if (d.kind === 'ask') {
    approval.set({ input: o, reason: whyText(d.reason), madeAt: Date.now() })
    row('act', `Built an order and stopped for you: ${line}`)
  } else place(o)
}

function place(o: OrderInput) {
  const r = openPosition({ market: o.market, side: o.side, margin: o.margin, leverage: o.leverage, stopLoss: o.stop_loss, takeProfit: o.take_profit, by: 'agent' })
  if (r.ok) row('act', `Opened ${o.side} ${o.market} with your practice balance.`)
  else row('say', `The order was refused. ${reasonText(r.reason)}`)
}

export function answerApproval(yes: boolean) {
  const a = approval.get()
  if (!a) return
  approval.set(null)
  const input = JSON.stringify(a.input)
  if (!yes) {
    journal({ tool: 'propose_order', input, decision: 'declined', why: 'user' })
    return row('say', 'Understood, not placing it.')
  }
  if (Date.now() - a.madeAt > APPROVAL_MS) return row('say', 'That plan is more than two minutes old and price has moved. Ask for a new read.')
  // the world may have changed since the proposal, so the policy is asked again
  const again = authorize(toolByName.get('propose_order')!, a.input as never, limits.get(), accountView())
  if (again.kind === 'deny') return row('say', `I cannot place it any more. ${whyText(again.reason)}`)
  journal({ tool: 'propose_order', input, decision: 'approved', why: 'user' })
  place(a.input)
}

/** The plan is already in the ticket, so an order sent from there settles it: approving it as well would open it twice. */
export function placedByHand(market: string) {
  const a = approval.get()
  if (a?.input.market !== market) return
  approval.set(null)
  journal({ tool: 'propose_order', input: JSON.stringify(a.input), decision: 'declined', why: 'placed_by_hand' })
  row('say', 'You sent an order yourself, so I dropped my plan.')
}

/** A reply under a note. Under Kestrel's own notes it answers with where the note stands now. */
export function replyToNote(n: Note, text: string) {
  const clean = text.trim()
  if (!clean) return
  comment(n.id, 'user', clean)
  const last = now.candles.at(-1)?.c
  if (n.by !== 'agent' || limits.get().killSwitch || last === undefined || now.key.split(':')[0] !== n.market.replace('-PERP', '')) return
  const input = { at: n.at, title: n.title, text: standing(n, last).slice(0, 280), basis: 'manual', reply_to: n.id }
  if (decide('write_note', input).kind === 'allow') setTimeout(() => comment(n.id, 'agent', input.text), 500)
}

// ---- the chat: what it can do with a typed line from numbers alone

export const EXAMPLES = ['What would prove you wrong?', 'Which news is coming?', 'Draw a fib', 'Show RSI', 'How is my account?', 'Review my last trade', 'Read ETH on 1h']

export function ask(line: string) {
  const text = line.trim()
  if (!text) return
  const i = understand(text)
  if (i.kind === 'help') return helpOpen.set(true)
  helpOpen.set(false)
  row('user', text)
  if (limits.get().killSwitch) return row('stop', 'I am stopped. Turn me back on first.')
  switch (i.kind) {
    case 'read': return void readNow()
    case 'fib': return void drawFib()
    case 'go': return void go(i.coin, i.interval, i.read)
    case 'wrong': return sayStanding()
    case 'news': return sayNews()
    case 'account': return sayAccount()
    case 'last': return sayLastTrade()
    case 'explain': return row('say', `${i.name}. ${i.text}`)
    case 'indicator': return toggle(i.id, i.on)
    case 'clear': {
      const v = view.get()
      stopRun()
      clearAgent(marketId(v.coin), v.interval)
      return row('say', 'I took my drawings and notes off this chart. Yours are still there, and so are notes you replied to.')
    }
    case 'order': return row('say', 'I do not take orders from the chat in this preview. Use the ticket on the right, or ask me to read the chart: if there is a setup, I fill in an order for you to approve.')
    default: return row('say', 'I did not get that. In this preview I know this chart, the news, your account, and the words traders use. Open Help to see what to ask.')
  }
}

function toggle(id: IndicatorId, on: boolean) {
  const { name, hint, pane } = INDICATORS.find(x => x.id === id)!
  const shown = indicators.get()
  if (shown.includes(id) === on) return row('say', `${name} is already ${on ? 'on' : 'off'}.`)
  indicators.set(on ? [...shown, id] : shown.filter(x => x !== id))
  row('say', on ? `${name} is on${pane === 'own' ? ', under the candles' : ''}. ${hint}` : `${name} is off.`)
}

async function go(coin: Coin | undefined, interval: Interval | undefined, read: boolean) {
  const v = view.get()
  const next = { coin: coin ?? v.coin, interval: interval ?? v.interval }
  const name = `${marketId(next.coin)} on ${next.interval.replace('d', 'D')}`
  if (keyOf(next) === keyOf(v)) return read ? readNow() : row('say', `You are already looking at ${name}.`)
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
  if (!notes.length || last === undefined) return row('say', 'I have no notes on this chart yet. Ask me to read it first.')
  for (const n of notes) row('note', `${n.title}: ${standing(n, last)}`, n.id)
}

function sayNews() {
  const c = calendar.get()
  if (c.state !== 'ready') return row('say', c.state === 'error' ? 'The calendar did not load. Reload the page to try again.' : 'The calendar is still loading.')
  const next = c.events.filter(e => e.country === 'USD' && e.at > Date.now()).slice(0, 3)
  if (!next.length) return row('say', 'No more US releases of medium or high impact this week. The feed only covers the current week.')
  for (const e of next) row('say', `${e.title} in ${duration(e.at - Date.now())}, ${e.impact} impact${e.forecast ? `, forecast ${e.forecast.raw}` : ''}${e.previous ? `, previous ${e.previous.raw}` : ''}.`)
}

function sayAccount() {
  const s = account.get()
  const eq = equityNow()
  if (eq === null) return row('say', 'I am missing a live price for one of your positions, so I will not guess your equity.')
  const peak = Math.max(s.watch?.peak ?? eq, eq)
  const day = s.watch?.dayOpen ?? eq
  const { maxDrawdown, maxDailyLoss } = DEFAULT_RULES.risk
  row('say', `Equity ${usd(eq)}, ${s.positions.length} open. You can lose ${usd(Math.max(0, eq - day * (1 - maxDailyLoss)), 0)} more today, or ${usd(Math.max(0, eq - peak * (1 - maxDrawdown)), 0)} from here in total, before the run ends.`)
}

function sayLastTrade() {
  const t = account.get().history[0]
  if (!t) return row('say', 'You have not closed a trade yet.')
  const held = duration(t.closedAt - t.openedAt)
  row('say', `${t.side === 'long' ? 'Long' : 'Short'} ${t.market} at ${t.leverage}x, held ${held}, ended ${signedUsd(t.net)}. Fees were ${usd(t.fees)} of that.${t.reason === 'liquidation' ? ' It was liquidated: a stop inside the liquidation price would have kept part of the margin.' : t.net < 0 && t.reason === 'user' ? ' You closed it by hand at a loss. Was that the plan when you opened it?' : ''}`)
}

const MET = 'kestrel.met'
/** One read on the first visit, so the chart is never empty for someone new. */
export function greet() {
  if (localStorage.getItem(MET)) return
  localStorage.setItem(MET, '1')
  row('say', 'Hi, I am Kestrel. I read the chart with you and leave my notes on it. New to this? Open Help above.')
  void readNow()
}
