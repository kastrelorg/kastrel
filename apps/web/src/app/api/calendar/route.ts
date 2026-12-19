import { NextResponse } from 'next/server'
import { parseFeed, relevant } from '@kestrel/market'

const FEED = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'

/** This week's macro releases. The source allows few requests, so one answer serves everyone for half an hour. */
export async function GET() {
  try {
    const r = await fetch(FEED, { next: { revalidate: 1800 }, signal: AbortSignal.timeout(8000) })
    if (!r.ok) throw new Error(`calendar feed ${r.status}`)
    const { events, skipped } = parseFeed(await r.json())
    if (skipped.length) console.warn('calendar rows skipped', skipped)
    return NextResponse.json({ events: events.filter(relevant) }, { headers: { 'cache-control': 'public, s-maxage=1800, stale-while-revalidate=7200' } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: 'calendar_unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } })
  }
}
