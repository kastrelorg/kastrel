import { parseFeed, relevant, type EconEvent } from '@kastrel/market'

const FEED = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'

/** This week's macro releases. The source allows few requests, so one answer serves everyone for half an hour. */
export async function thisWeek(): Promise<EconEvent[]> {
  const r = await fetch(FEED, { next: { revalidate: 1800 }, signal: AbortSignal.timeout(8000) })
  if (!r.ok) throw new Error(`calendar feed ${r.status}`)
  const { events, skipped } = parseFeed(await r.json())
  if (skipped.length) console.warn('calendar rows skipped', skipped)
  return events.filter(relevant)
}
