/*
 * What the chat may spend. There is no sign-in, so a visitor is an IP address. The counts live in
 * this server's memory: several servers each count for themselves, and a restart forgets. The hard
 * stop is the spend limit on the Anthropic account; this keeps one visitor from using it all up.
 */

export interface Budget {
  /** USD a day for everyone together, and for one visitor */
  dayUsd: number
  visitorUsd: number
  questionsPerHour: number
  atOnce: number
}

export type Refused = 'budget' | 'your_budget' | 'too_many' | 'too_fast'

interface Visitor { usd: number; asked: number[]; running: number }

const HOUR = 3_600_000

export function makeBudget(b: Budget) {
  let day = -1
  let spent = 0
  let visitors = new Map<string, Visitor>()

  function visitor(ip: string, now: number): Visitor {
    const today = Math.floor(now / (24 * HOUR))
    if (today !== day) {
      day = today
      spent = 0
      // whoever is still being answered keeps their place, or their release would count below zero
      visitors = new Map([...visitors].filter(([, v]) => v.running > 0).map(([k, v]) => [k, { ...v, usd: 0 }]))
    }
    let v = visitors.get(ip)
    if (!v) visitors.set(ip, (v = { usd: 0, asked: [], running: 0 }))
    v.asked = v.asked.filter(t => now - t < HOUR)
    return v
  }

  return {
    /** Takes a place for one request, or says why not. A new question counts; the steps that follow it do not. */
    enter(ip: string, question: boolean, now = Date.now()): Refused | null {
      const v = visitor(ip, now)
      if (spent >= b.dayUsd) return 'budget'
      if (v.usd >= b.visitorUsd) return 'your_budget'
      if (v.running >= b.atOnce) return 'too_many'
      if (question && v.asked.length >= b.questionsPerHour) return 'too_fast'
      if (question) v.asked.push(now)
      v.running++
      return null
    },
    spend(ip: string, usd: number, now = Date.now()) {
      visitor(ip, now).usd += usd
      spent += usd
    },
    leave(ip: string, now = Date.now()) {
      const v = visitor(ip, now)
      v.running = Math.max(0, v.running - 1)
    },
  }
}
