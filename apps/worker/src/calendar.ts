import { parseFeed, seriesFor, type EconEvent, type Get, type Skipped, type Value } from '@kastrel/market'

/*
 * Keeps the economic calendar: the weekly feed every 30 minutes (it covers the current week only,
 * so history builds up from the day the worker starts), and actual values from FRED for past US
 * releases when a key is set.
 */

export const FF_THIS_WEEK = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'

export interface CalendarStore {
  /** Replaces one source's events between `from` and `to` (a release can be moved or dropped), keeping actuals already found. */
  replace(source: EconEvent['source'], from: number, to: number, events: EconEvent[]): Promise<void>
  between(from: number, to: number): Promise<EconEvent[]>
  setActual(id: string, actual: Value): Promise<void>
}

export function memoryCalendar(): CalendarStore {
  const rows = new Map<string, EconEvent>()
  return {
    async replace(source, from, to, events) {
      const known = new Map<string, Value | undefined>()
      for (const [id, e] of rows) {
        if (e.source !== source || e.at < from || e.at > to) continue
        known.set(id, e.actual)
        rows.delete(id)
      }
      for (const e of events) rows.set(e.id, { ...e, actual: e.actual ?? known.get(e.id) })
    },
    async between(from, to) {
      return [...rows.values()].filter(e => e.at >= from && e.at <= to).sort((a, b) => a.at - b.at)
    },
    async setActual(id, actual) {
      const e = rows.get(id)
      if (e) rows.set(id, { ...e, actual })
    },
  }
}

export async function refreshCalendar(get: Get, store: CalendarStore, url = FF_THIS_WEEK): Promise<{ events: number; skipped: Skipped[] }> {
  const r = await get(url)
  if (!r.ok) throw new Error(`calendar feed ${r.status}`)
  const { events, skipped } = parseFeed(await r.json())
  // a week always has releases; an empty answer is a fault, and storing it would wipe the week
  if (!events.length) throw new Error(`calendar feed returned no events (${skipped.length} unreadable rows)`)
  await store.replace('forexfactory', events[0].at, events.at(-1)!.at, events)
  return { events: events.length, skipped }
}

/** Fills actuals for past US releases FRED carries. Returns how many were filled this time. */
export async function fillActuals(actual: (e: EconEvent) => Promise<Value | null>, store: CalendarStore, now: number, lookbackMs = 7 * 86_400_000): Promise<number> {
  const due = (await store.between(now - lookbackMs, now)).filter(e => !e.actual && seriesFor(e))
  let filled = 0
  for (const e of due) {
    const v = await actual(e)
    if (!v) continue
    await store.setActual(e.id, v)
    filled++
  }
  return filled
}
