/*
 * Trading sessions in New York time, the clock ICT-style killzones are defined on. The offset comes
 * from the platform's time zone data, so daylight saving is handled: London open is 07:00 UTC in
 * winter and 06:00 UTC in summer.
 */

export type Killzone = 'asia' | 'london' | 'ny_am' | 'ny_lunch' | 'ny_pm'

/** Minutes after New York midnight: [start, end). Lunch is listed so it can be avoided, not traded. */
export const KILLZONES: Record<Killzone, [number, number]> = {
  asia: [20 * 60, 24 * 60],
  london: [2 * 60, 5 * 60],
  ny_am: [7 * 60, 10 * 60],
  ny_lunch: [12 * 60, 13 * 60],
  ny_pm: [13 * 60 + 30, 16 * 60],
}

const HOUR = 3_600_000
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
// New York offsets are whole hours and change on an hour boundary, so one lookup per UTC hour is exact
const offsets = new Map<number, number>()

function offsetMs(t: number): number {
  const h = Math.floor(t / HOUR)
  let off = offsets.get(h)
  if (off === undefined) {
    const p = Object.fromEntries(fmt.formatToParts(h * HOUR).map(x => [x.type, x.value]))
    off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - h * HOUR
    if (offsets.size > 100_000) offsets.clear()
    offsets.set(h, off)
  }
  return off
}

export interface NyClock {
  /** minutes after New York midnight */
  minute: number
  /** 0 Sunday to 6 Saturday, in New York */
  weekday: number
}

export function newYorkClock(t: number): NyClock {
  const local = new Date(t + offsetMs(t))
  return { minute: local.getUTCHours() * 60 + local.getUTCMinutes(), weekday: local.getUTCDay() }
}

export function killzone(t: number): Killzone | null {
  const { minute } = newYorkClock(t)
  for (const [k, [from, to]] of Object.entries(KILLZONES) as [Killzone, [number, number]][]) if (minute >= from && minute < to) return k
  return null
}
