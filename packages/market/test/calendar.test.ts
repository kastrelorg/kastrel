import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chartMarkers, classify, highImpactNear, parseFeed, parseValue, relevant, surprise, type EconEvent } from '../src/calendar.ts'

// rows as the weekly feed serves them, December 2026
const FEED = [
  { title: 'Core PPI m/m', country: 'USD', date: '2026-12-15T08:30:00-05:00', impact: 'High', forecast: '0.2%', previous: '0.3%' },
  { title: 'PPI m/m', country: 'USD', date: '2026-12-15T08:30:00-05:00', impact: 'High', forecast: '-0.1%', previous: '0.3%' },
  { title: 'Empire State Manufacturing Index', country: 'USD', date: '2026-12-15T08:30:00-05:00', impact: 'Low', forecast: '10.4', previous: '7.8' },
  { title: 'Unemployment Claims', country: 'USD', date: '2026-12-17T08:30:00-05:00', impact: 'High', forecast: '220K', previous: '248K' },
  { title: 'Flash Manufacturing PMI', country: 'USD', date: '2026-12-16T09:45:00-05:00', impact: 'Medium', forecast: '52.1', previous: '52.4' },
  { title: 'CPI y/y', country: 'GBP', date: '2026-12-16T02:00:00-05:00', impact: 'High', forecast: '3.4%', previous: '3.6%' },
  { title: 'German ifo Business Climate', country: 'EUR', date: '2026-12-17T04:00:00-05:00', impact: 'Medium', forecast: '88.2', previous: '88.0' },
  { title: 'Bank Holiday', country: 'All', date: '2026-12-18T00:00:00-05:00', impact: 'Holiday', forecast: '', previous: '' },
  { title: 'Mystery Row', country: 'USD', date: 'soon', impact: 'High' },
]

test('values keep their unit; text that is not a number stays readable', () => {
  assert.deepEqual(parseValue('0.2%'), { raw: '0.2%', n: 0.2, unit: '%' })
  assert.deepEqual(parseValue('-0.78T'), { raw: '-0.78T', n: -0.78, unit: 'T' })
  assert.deepEqual(parseValue('248K'), { raw: '248K', n: 248, unit: 'K' })
  assert.deepEqual(parseValue('<0.1%'), { raw: '<0.1%', n: null, unit: '' })
  assert.equal(parseValue(''), undefined)
})

test('titles map to the release they are', () => {
  const kinds: [string, string][] = [
    ['Core PPI m/m', 'ppi'], ['CPI y/y', 'cpi'], ['Core PCE Price Index m/m', 'pce'], ['Non-Farm Employment Change', 'jobs'],
    ['Employment Change', 'jobs'], ['ADP Non-Farm Employment Change', 'other'], ['Monetary Policy Summary', 'rate'],
    ['Unemployment Claims', 'claims'], ['Unemployment Rate', 'unemployment'],
    ['ISM Manufacturing PMI', 'pmi'], ['Advance GDP q/q', 'gdp'], ['Core Retail Sales m/m', 'retail'],
    ['Federal Funds Rate', 'rate'], ['FOMC Statement', 'rate'], ['FOMC Meeting Minutes', 'minutes'],
    ['FOMC Member Bowman Speaks', 'speech'], ['ECB Press Conference', 'speech'], ['Prelim UoM Consumer Sentiment', 'sentiment'],
  ]
  for (const [title, kind] of kinds) assert.equal(classify(title), kind, title)
})

test('the feed parses to UTC, with every row it could not read listed and why', () => {
  const { events, skipped } = parseFeed(FEED)
  assert.equal(events.length, 8)
  assert.deepEqual(skipped, [{ title: 'Mystery Row', reason: 'unreadable date "soon"' }])
  const ppi = events.find(e => e.title === 'Core PPI m/m')!
  assert.equal(ppi.at, Date.UTC(2026, 11, 15, 13, 30))
  assert.equal(ppi.id, `ff:USD:core-ppi-m-m:${Date.UTC(2026, 11, 15, 13, 30) / 1000}`)
  assert.equal(ppi.kind, 'ppi')
  assert.equal(ppi.forecast?.n, 0.2)
  assert.equal(ppi.actual, undefined)
  assert.throws(() => parseFeed({ error: 'rate limited' }), /not a list/)
})

test('crypto cares about US high and medium, and only high elsewhere', () => {
  const { events } = parseFeed(FEED)
  const kept = events.filter(relevant).map(e => `${e.country} ${e.title}`)
  assert.deepEqual(kept, ['USD Core PPI m/m', 'USD PPI m/m', 'GBP CPI y/y', 'USD Flash Manufacturing PMI', 'USD Unemployment Claims'])
})

test('surprise compares actual with forecast in the same unit', () => {
  const e = { forecast: parseValue('0.2%'), actual: parseValue('0.4%') } as EconEvent
  assert.deepEqual(surprise(e), { diff: 0.2, dir: 'above' })
  assert.equal(surprise({ ...e, actual: parseValue('220K') }), null)
  assert.equal(surprise({ ...e, actual: undefined }), null)
})

test('the guard window runs from 30 minutes before a high-impact US release to 15 after', () => {
  const { events } = parseFeed(FEED)
  const at = Date.UTC(2026, 11, 15, 13, 30)
  assert.equal(highImpactNear(events, at - 31 * 60_000), null)
  assert.equal(highImpactNear(events, at - 29 * 60_000)?.title, 'Core PPI m/m')
  assert.equal(highImpactNear(events, at + 15 * 60_000)?.title, 'Core PPI m/m')
  assert.equal(highImpactNear(events, at + 16 * 60_000), null)
  // a high-impact release elsewhere does not trip it
  assert.equal(highImpactNear(events, Date.UTC(2026, 11, 16, 7, 0)), null)
})

test('markers sit on the candle of the release, upcoming ones beyond the last candle', () => {
  const { events } = parseFeed(FEED)
  const H = 3_600_000
  const now = Date.UTC(2026, 11, 16, 12, 0)
  const m = chartMarkers(events, Date.UTC(2026, 11, 15, 0, 0), H, now)
  const ppi = m.find(x => x.time === Date.UTC(2026, 11, 15, 13, 0))!
  assert.deepEqual(ppi.events.map(e => e.title), ['Core PPI m/m', 'PPI m/m']) // the low-impact Empire State is left out
  assert.equal(ppi.impact, 'high')
  assert.equal(ppi.upcoming, false)
  const pmi = m.find(x => x.events.some(e => e.kind === 'pmi'))!
  assert.equal(pmi.time, Date.UTC(2026, 11, 16, 14, 0))
  assert.equal(pmi.upcoming, true)
  assert.equal(pmi.impact, 'medium')
  // releases before the first candle are off the chart
  assert.equal(chartMarkers(events, Date.UTC(2026, 11, 17, 0, 0), H, now).length, 1)
})
