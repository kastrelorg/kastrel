import { NextResponse } from 'next/server'
import { thisWeek } from '../../../lib/server/calendar.ts'

export async function GET() {
  try {
    return NextResponse.json({ events: await thisWeek() }, { headers: { 'cache-control': 'public, s-maxage=1800, stale-while-revalidate=7200' } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: 'calendar_unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } })
  }
}
