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

/** One request being answered. */
export interface Place {
  /** what a model call really cost */
  spend(usd: number, now?: number): void
  leave(): void
}

interface Visitor { usd: number; asked: number[] }
interface Seat { ip: string; since: number; hold: number }

const HOUR = 3_600_000
/** longer than any request may run: whoever sits longer was cut off by the platform */
const STUCK = 150_000

export function makeBudget(b: Budget) {
  let day = -1
  let spent = 0
  let visitors = new Map<string, Visitor>()
  const seats = new Set<Seat>()

  function visitor(ip: string, now: number): Visitor {
    const today = Math.floor(now / (24 * HOUR))
    if (today !== day) {
      day = today
      spent = 0
      visitors = new Map()
    }
    let v = visitors.get(ip)
    if (!v) visitors.set(ip, (v = { usd: 0, asked: [] }))
    v.asked = v.asked.filter(t => now - t < HOUR)
    return v
  }
  function book(ip: string, usd: number, now: number) {
    visitor(ip, now).usd += usd
    spent += usd
  }
  const held = (of: Seat[]) => of.reduce((a, s) => a + s.hold, 0)

  return {
    /**
     * Takes a place for one request, or says why not. `hold` is the most it can cost. It counts as spent
     * until the real cost is known, so many requests at once cannot all slip in under the same limit.
     * A new question counts toward the hour; the steps that follow it do not.
     */
    enter(ip: string, question: boolean, hold = 0, now = Date.now()): Place | Refused {
      for (const s of seats) {
        if (now - s.since <= STUCK) continue
        // its cost never came in, so it is booked as the most it could have been
        seats.delete(s)
        book(s.ip, s.hold, now)
      }
      const v = visitor(ip, now)
      const mine = [...seats].filter(s => s.ip === ip)
      if (mine.length >= b.atOnce) return 'too_many'
      if (question && v.asked.length >= b.questionsPerHour) return 'too_fast'
      if (spent + held([...seats]) + hold > b.dayUsd) return 'budget'
      if (v.usd + held(mine) + hold > b.visitorUsd) return 'your_budget'
      if (question) v.asked.push(now)
      const seat: Seat = { ip, since: now, hold }
      seats.add(seat)
      return {
        spend(usd, at = Date.now()) {
          seat.hold = Math.max(0, seat.hold - usd)
          book(ip, usd, at)
        },
        leave: () => void seats.delete(seat),
      }
    },
  }
}
