import { say } from './account.ts'
import { coinOf, price } from './format.ts'
import { onMark, ctxs, type Coin } from './live.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'

/*
 * Price alerts. Kept in this browser and watched while the app is open in a tab, also a hidden one.
 * An alert fires once, and stays in the list with the time it did.
 */

export interface Alert {
  id: string
  market: string
  price: number
  direction: 'above' | 'below'
  note: string
  by: 'user' | 'agent'
  createdAt: number
  firedAt?: number
}

const KEY = 'kastrel.alerts.v1'
const MAX = 50

export const alerts = signal<Alert[]>([])

export const crossed = (a: Pick<Alert, 'direction' | 'price'>, mark: number) => (a.direction === 'above' ? mark >= a.price : mark <= a.price)

function change(fn: (list: Alert[]) => Alert[]) {
  alerts.update(fn)
  try {
    localStorage.setItem(KEY, JSON.stringify(alerts.get()))
  } catch (e) {
    console.error(e)
    say('This browser has no room left, so alerts will be gone after a reload.', 'bad')
  }
}

export type Added = { ok: true; alert: Alert } | { ok: false; why: string }

/** Without a direction, it is the side price has to come from. */
export function addAlert(a: { market: string; price: number; direction?: Alert['direction']; note?: string; by: Alert['by'] }): Added {
  const mark = ctxs[coinOf(a.market) as Coin]?.get()?.mark
  if (mark === undefined) return { ok: false, why: 'No live price yet. Try again in a moment.' }
  if (!(a.price > 0)) return { ok: false, why: 'Enter a price above zero.' }
  const direction = a.direction ?? (a.price >= mark ? 'above' : 'below')
  if (crossed({ direction, price: a.price }, mark)) return { ok: false, why: `Price is already ${direction} ${price(a.market, a.price)}.` }
  if (alerts.get().filter(x => !x.firedAt).length >= MAX) return { ok: false, why: `${MAX} waiting alerts is the limit. Remove one first.` }
  const alert: Alert = { id: crypto.randomUUID().slice(0, 8), market: a.market, price: a.price, direction, note: (a.note ?? '').slice(0, 140), by: a.by, createdAt: Date.now() }
  // only alerts that already rang make room
  change(list => [alert, ...list.filter(x => !x.firedAt), ...list.filter(x => x.firedAt).slice(0, MAX)])
  return { ok: true, alert }
}

export const removeAlert = (id: string) => change(list => list.filter(a => a.id !== id))

export function moveAlert(id: string, to: number): Added {
  const old = alerts.get().find(a => a.id === id)
  if (!old) return { ok: false, why: 'That alert is already gone.' }
  const r = addAlert({ ...old, price: to, direction: undefined })
  if (r.ok) removeAlert(id)
  return r
}

/** Two short notes. Browsers keep a page silent until it was clicked once, which is fine here. */
function chime() {
  try {
    const ac = new AudioContext()
    for (const [i, hz] of [660, 880].entries()) {
      const o = ac.createOscillator()
      const g = ac.createGain()
      const t = ac.currentTime + i * 0.16
      o.frequency.value = hz
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
      o.connect(g).connect(ac.destination)
      o.start(t)
      o.stop(t + 0.32)
    }
    setTimeout(() => void ac.close(), 1000)
  } catch (e) {
    console.warn('alert sound failed', e)
  }
}

export const lineOf = (a: Alert) => `${a.market} is ${a.direction} ${price(a.market, a.price)}${a.note ? `. ${a.note}` : ''}`

/** told: what else should hear about it, such as the chat */
export function startAlerts(told: (a: Alert) => void) {
  try {
    alerts.set(JSON.parse(saved(KEY) ?? '[]') as Alert[])
  } catch (e) {
    console.error(e)
    say('Your saved alerts could not be read in this browser.', 'bad')
  }
  onMark(coin => {
    const mark = ctxs[coin].get()?.mark
    if (mark === undefined) return
    const fired = alerts.get().filter(a => !a.firedAt && coinOf(a.market) === coin && crossed(a, mark))
    if (!fired.length) return
    const at = Date.now()
    change(list => list.map(a => (fired.some(f => f.id === a.id) ? { ...a, firedAt: at } : a)))
    chime()
    for (const a of fired) {
      say(`Alert: ${lineOf(a)}`)
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('Kastrel alert', { body: lineOf(a), icon: '/apple-icon.png', tag: a.id })
      told(a)
    }
  })
}
