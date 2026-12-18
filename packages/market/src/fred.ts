import type { EconEvent, Value } from './calendar.ts'

/*
 * Actual values for the main US releases, from FRED (St. Louis Fed, free key). The weekly feed has
 * forecasts but no actuals, and FRED is the official free source for these series.
 *
 * FRED revises history, so the value read is the one known on the release day (its real-time
 * vintage), not today's revised number. It is only read once FRED lists the release day as a
 * vintage date of the series: asked too early, the latest value would still be last month's.
 * Percent changes are computed from index levels and rounded like the headline, so in rare cases
 * they can differ from the published figure by 0.1.
 */

export const FRED_URL = 'https://api.stlouisfed.org/fred'

type Transform = 'pct_mom' | 'pct_yoy' | 'change' | 'level' | 'thousands'

interface SeriesMap { title: RegExp; series: string; transform: Transform; unit: Value['unit'] }

// titles as the weekly feed writes them; every id checked on fred.stlouisfed.org, all seasonally
// adjusted except CPIAUCNS, because the CPI y/y headline is published unadjusted
export const FRED_SERIES: SeriesMap[] = [
  { title: /^CPI m\/m$/, series: 'CPIAUCSL', transform: 'pct_mom', unit: '%' },
  { title: /^Core CPI m\/m$/, series: 'CPILFESL', transform: 'pct_mom', unit: '%' },
  { title: /^CPI y\/y$/, series: 'CPIAUCNS', transform: 'pct_yoy', unit: '%' },
  { title: /^PPI m\/m$/, series: 'PPIFIS', transform: 'pct_mom', unit: '%' },
  { title: /^Core PPI m\/m$/, series: 'PPIFES', transform: 'pct_mom', unit: '%' },
  { title: /^Non-Farm Employment Change$/, series: 'PAYEMS', transform: 'change', unit: 'K' },
  { title: /^Unemployment Rate$/, series: 'UNRATE', transform: 'level', unit: '%' },
  { title: /^Retail Sales m\/m$/, series: 'RSAFS', transform: 'pct_mom', unit: '%' },
  { title: /^Core Retail Sales m\/m$/, series: 'RSFSXMV', transform: 'pct_mom', unit: '%' },
  { title: /^Unemployment Claims$/, series: 'ICSA', transform: 'thousands', unit: 'K' },
  { title: /^Core PCE Price Index m\/m$/, series: 'PCEPILFE', transform: 'pct_mom', unit: '%' },
  { title: /^(Advance|Prelim|Final) GDP q\/q$/, series: 'A191RL1Q225SBEA', transform: 'level', unit: '%' },
]

export const seriesFor = (e: EconEvent): SeriesMap | undefined =>
  e.country === 'USD' ? FRED_SERIES.find(s => s.title.test(e.title)) : undefined

const nyDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })

export type Get = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Newest first, as FRED returns them with sort_order=desc. Missing values (".") are dropped. */
export function applyTransform(values: number[], t: Transform): number | null {
  const [a, b] = values
  switch (t) {
    case 'level': return a ?? null
    case 'thousands': return a === undefined ? null : Math.round(a / 1000)
    case 'change': return a === undefined || b === undefined ? null : Math.round(a - b)
    case 'pct_mom': return a === undefined || b === undefined ? null : +((a / b - 1) * 100).toFixed(1)
    case 'pct_yoy': return values.length < 13 ? null : +((a / values[12] - 1) * 100).toFixed(1)
  }
}

export function fred(apiKey: string, get: Get = fetch as unknown as Get, base = FRED_URL) {
  async function call<T>(path: string, params: Record<string, string>): Promise<T> {
    const q = new URLSearchParams({ ...params, api_key: apiKey, file_type: 'json' })
    const r = await get(`${base}/${path}?${q}`)
    if (!r.ok) throw new Error(`fred ${path} ${r.status}`)
    return (await r.json()) as T
  }

  /**
   * The actual value of a past release, or null while FRED has not published that day's vintage
   * yet (try again on the next poll). Events FRED does not carry return null as well.
   */
  async function actual(e: EconEvent): Promise<Value | null> {
    const s = seriesFor(e)
    if (!s) return null
    const day = nyDate.format(e.at)
    const v = await call<{ vintage_dates: string[] }>('series/vintagedates', { series_id: s.series, sort_order: 'desc', limit: '10' })
    if (!v.vintage_dates.includes(day)) return null
    const o = await call<{ observations: { date: string; value: string }[] }>('series/observations', {
      series_id: s.series, realtime_start: day, realtime_end: day, sort_order: 'desc', limit: '13',
    })
    const values = o.observations.filter(x => x.value !== '.').map(x => +x.value)
    const n = applyTransform(values, s.transform)
    if (n === null) return null
    const raw = `${n}${s.unit}`
    return { raw, n, unit: s.unit }
  }

  return { actual }
}
