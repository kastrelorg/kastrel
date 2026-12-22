/*
 * Economic calendar: scheduled macro releases (CPI, PPI, PMI, payrolls, rate decisions) that move
 * crypto with everything else. Parsed into one shape whatever the source, so the chart can mark
 * each release on its candle, past or upcoming, and the agent and policy can see event risk.
 *
 * The weekly feed (nfs.faireconomy.media) carries time, impact, forecast and previous, but no
 * actual value and only the current week. Actuals for US series can be added from FRED.
 */

export type Impact = 'high' | 'medium' | 'low' | 'holiday'
export type EventKind =
  | 'cpi' | 'ppi' | 'pce' | 'jobs' | 'unemployment' | 'claims' | 'pmi' | 'gdp' | 'retail'
  | 'rate' | 'minutes' | 'speech' | 'sentiment' | 'other'

export interface Value {
  raw: string
  /** null when the text is not a plain number, such as "<0.1%" */
  n: number | null
  unit: '' | '%' | 'K' | 'M' | 'B' | 'T'
}

export interface EconEvent {
  id: string
  /** release time, ms UTC */
  at: number
  /** currency the release belongs to, as the feed names it: USD, EUR, JPY, or All */
  country: string
  title: string
  kind: EventKind
  impact: Impact
  forecast?: Value
  previous?: Value
  actual?: Value
  source: 'forexfactory' | 'fred'
}

export interface Skipped { title: string; reason: string }

export function parseValue(s: unknown): Value | undefined {
  if (typeof s !== 'string' || !s.trim()) return undefined
  const raw = s.trim().slice(0, 20)
  const m = /^([+-]?\d+(?:\.\d+)?)([%KMBT]?)$/i.exec(raw)
  return m ? { raw, n: +m[1], unit: m[2].toUpperCase() as Value['unit'] } : { raw, n: null, unit: '' }
}

// order matters: "Unemployment Claims" before "Unemployment Rate", "Core PCE" before "CPI"
const KINDS: [EventKind, RegExp][] = [
  ['minutes', /\bminutes\b/i],
  ['speech', /\b(speaks|speech|testifies|testimony|press conference)\b/i],
  ['rate', /\b(funds rate|bank rate|policy rate|cash rate|refinancing rate|rate decision|rate statement|FOMC statement|monetary policy (statement|summary)|interest rate)\b/i],
  ['pce', /\bPCE\b/i],
  ['cpi', /\b(CPI|consumer price)/i],
  ['ppi', /\b(PPI|producer price)/i],
  // official payrolls (US non-farm, other countries' employment change), not ADP's private estimate
  ['jobs', /^(?!.*\bADP\b).*\b(non-farm|nonfarm|NFP|employment change)\b/i],
  ['claims', /\b(unemployment|jobless) claims\b/i],
  ['unemployment', /\bunemployment rate\b/i],
  ['pmi', /\b(PMI|ISM)\b/i],
  ['gdp', /\bGDP\b/i],
  ['retail', /\bretail sales\b/i],
  ['sentiment', /\b(sentiment|confidence)\b/i],
]

export const classify = (title: string): EventKind => KINDS.find(([, re]) => re.test(title))?.[0] ?? 'other'

const IMPACTS: Record<string, Impact> = { high: 'high', medium: 'medium', low: 'low', holiday: 'holiday', 'non-economic': 'low' }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Titles end up in front of the model, so what comes from the feed is one short line of plain words. */
const named = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/[^\p{L}\p{N} .,:%()/&'+-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * The weekly JSON feed. Times carry their own offset (New York), so Date.parse gives UTC. A row
 * this code does not understand is returned in `skipped` with the reason, never silently dropped.
 */
export function parseFeed(raw: unknown): { events: EconEvent[]; skipped: Skipped[] } {
  if (!Array.isArray(raw)) throw new Error('calendar feed is not a list')
  const events: EconEvent[] = []
  const skipped: Skipped[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const title = named(r?.title, 80)
    const country = named(r?.country, 12)
    const at = typeof r?.date === 'string' ? Date.parse(r.date) : NaN
    const impact = IMPACTS[String(r?.impact ?? '').toLowerCase()]
    if (!title || !country) { skipped.push({ title: title || '?', reason: 'no title or country' }); continue }
    if (Number.isNaN(at)) { skipped.push({ title, reason: `unreadable date ${JSON.stringify(r.date)}` }); continue }
    if (!impact) { skipped.push({ title, reason: `unknown impact ${JSON.stringify(r.impact)}` }); continue }
    events.push({
      id: `ff:${country}:${slug(title)}:${at / 1000}`,
      at, country, title, kind: classify(title), impact,
      forecast: parseValue(r.forecast), previous: parseValue(r.previous), actual: parseValue(r.actual),
      source: 'forexfactory',
    })
  }
  return { events: events.sort((a, b) => a.at - b.at), skipped }
}

/** What moves crypto: every high or medium US release, and only high-impact releases elsewhere. */
export const relevant = (e: EconEvent): boolean =>
  e.impact !== 'holiday' && (e.country === 'USD' ? e.impact !== 'low' : e.impact === 'high')

/** Actual against forecast, in the release's own unit. */
export function surprise(e: EconEvent): { diff: number; dir: 'above' | 'below' | 'inline' } | null {
  const a = e.actual
  const f = e.forecast
  if (a?.n == null || f?.n == null || a.unit !== f.unit) return null
  const diff = +(a.n - f.n).toFixed(6)
  return { diff, dir: diff > 0 ? 'above' : diff < 0 ? 'below' : 'inline' }
}

export const EVENT_GUARD = { beforeMs: 30 * 60_000, afterMs: 15 * 60_000 }

/**
 * The high-impact US release whose guard window covers `now`: from 30 minutes before it until
 * 15 minutes after. Spreads widen and stops slip around these, so new trades wait for the user.
 */
export function highImpactNear(events: EconEvent[], now: number, w = EVENT_GUARD): EconEvent | null {
  return events.find(e => e.country === 'USD' && e.impact === 'high' && now >= e.at - w.beforeMs && now <= e.at + w.afterMs) ?? null
}

export interface Marker {
  /** open time of the candle the release falls in, ms; past the last candle for upcoming ones */
  time: number
  upcoming: boolean
  /** the strongest impact in the group decides the icon */
  impact: Impact
  events: EconEvent[]
}

const RANK: Record<Impact, number> = { high: 3, medium: 2, low: 1, holiday: 0 }

/**
 * One marker per candle that has releases in it, including candles not drawn yet, so upcoming
 * releases show to the right of price with their forecast. Releases before the first candle are
 * off the chart and left out.
 */
export function chartMarkers(events: EconEvent[], firstCandle: number, barMs: number, now: number, keep: (e: EconEvent) => boolean = relevant): Marker[] {
  const groups = new Map<number, EconEvent[]>()
  for (const e of events) {
    if (!keep(e)) continue
    const time = Math.floor(e.at / barMs) * barMs
    if (time < firstCandle) continue
    groups.set(time, [...(groups.get(time) ?? []), e])
  }
  return [...groups].sort((a, b) => a[0] - b[0]).map(([time, es]) => ({
    time,
    upcoming: es.some(e => e.at > now),
    impact: es.reduce<Impact>((best, e) => (RANK[e.impact] > RANK[best] ? e.impact : best), 'holiday'),
    events: es,
  }))
}
