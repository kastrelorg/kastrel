import { MARKETS, type Position } from '@kastrel/paper-engine'
import { account, markOf, moveOrder, say, setStops, type Result } from './account.ts'
import { alerts, moveAlert } from './alerts.ts'
import { C } from './chart/theme.ts'
import { price, reasonText, signedUsd } from './format.ts'
import { netAt } from './sizing.ts'

/*
 * What the lines on the chart do when they are dragged. An id is what the line is, then whose:
 * e entry, s stop, t target, o resting order, a alert.
 */

const split = (id: string) => [id.slice(0, 1), id.slice(2)] as const
const position = (id: string) => account.get().positions.find(p => p.id === id)

/** Pulling the entry line makes a new stop or target, whichever side of price it lands on. */
function roleOf(kind: string, p: Position, at: number): 's' | 't' {
  if (kind !== 'e') return kind as 's' | 't'
  const mark = markOf(p.market) ?? p.entry
  return (p.side === 'long') === at < mark ? 's' : 't'
}

export function dragText(id: string, at: number): { title: string; color: string } {
  const [kind, key] = split(id)
  const p = position(key)
  if (p) {
    const role = roleOf(kind, p, at)
    const net = netAt(MARKETS.get(p.market)!, p, at)
    return { title: `${role === 's' ? 'Stop' : 'Target'} ${signedUsd(net)}`, color: role === 's' ? C.down : C.up }
  }
  return kind === 'a' ? { title: 'Alert', color: C.accent } : { title: 'Move order', color: C.ink }
}

const told = (r: Result, done: string) => (r.ok ? say(done) : say(reasonText(r.reason), 'bad'))

export function drop(id: string, at: number) {
  const [kind, key] = split(id)
  if (kind === 'a') {
    const a = alerts.get().find(x => x.id === key)
    if (!a) return
    const r = moveAlert(key, at)
    return say(r.ok ? `Alert moved to ${price(a.market, at)}.` : r.why, r.ok ? 'plain' : 'bad')
  }
  if (kind === 'o') {
    const o = account.get().orders.find(x => x.id === key)
    if (o) told(moveOrder(o, at), `Order moved to ${price(o.market, at)}.`)
    return
  }
  const p = position(key)
  if (!p) return
  const { stopLoss, takeProfit, trail } = p
  if (roleOf(kind, p, at) === 't') return told(setStops(p.id, { stopLoss, takeProfit: at, trail }), `Target at ${price(p.market, at)}.`)
  // a trailing stop that is moved by hand keeps trailing, from its new distance
  const mark = markOf(p.market)
  const next = trail === undefined || !mark ? undefined : Math.abs(mark - at) / mark
  told(setStops(p.id, { stopLoss: next === undefined ? at : undefined, takeProfit, trail: next }), `Stop at ${price(p.market, at)}.`)
}
