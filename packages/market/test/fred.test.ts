import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeed } from '../src/calendar.ts'
import { applyTransform, fred, seriesFor, type Get } from '../src/fred.ts'

const [cpi, claims, pmi] = parseFeed([
  { title: 'CPI m/m', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '0.2%', previous: '0.3%' },
  { title: 'Unemployment Claims', country: 'USD', date: '2026-12-11T08:30:00-05:00', impact: 'High', forecast: '220K', previous: '248K' },
  { title: 'Flash Manufacturing PMI', country: 'USD', date: '2026-12-16T09:45:00-05:00', impact: 'Medium', forecast: '52.1', previous: '52.4' },
]).events

function fake(vintages: string[], observations: [string, string][]) {
  const urls: string[] = []
  const get: Get = async url => {
    urls.push(url)
    const body = url.includes('vintagedates')
      ? { vintage_dates: vintages }
      : { observations: observations.map(([date, value]) => ({ date, value })) }
    return { ok: true, status: 200, json: async () => body }
  }
  return { get, urls }
}

test('transforms match how the headline is quoted', () => {
  assert.equal(applyTransform([310.5, 309.6], 'pct_mom'), 0.3)
  assert.equal(applyTransform([159_500, 159_436], 'change'), 64)
  assert.equal(applyTransform([224_000], 'thousands'), 224)
  assert.equal(applyTransform([4.4], 'level'), 4.4)
  assert.equal(applyTransform([103, ...Array(11).fill(101), 100], 'pct_yoy'), 3)
  assert.equal(applyTransform([103, 101], 'pct_yoy'), null)
})

test('only mapped US series are looked up; PMI has no free official source', () => {
  assert.equal(seriesFor(cpi)?.series, 'CPIAUCSL')
  assert.equal(seriesFor(claims)?.series, 'ICSA')
  assert.equal(seriesFor(pmi), undefined)
})

test('the actual is the value known on the release day, read once FRED has that vintage', async () => {
  const f = fake(['2026-12-10', '2026-11-13'], [['2026-11-01', '310.5'], ['2026-10-01', '309.6']])
  assert.deepEqual(await fred('k', f.get).actual(cpi), { raw: '0.3%', n: 0.3, unit: '%' })
  const obs = f.urls.find(u => u.includes('observations'))!
  assert.match(obs, /realtime_start=2026-12-10&realtime_end=2026-12-10/)
  assert.match(obs, /api_key=k/)
})

test('before FRED publishes the release day, there is no actual yet, not last month\'s value', async () => {
  const f = fake(['2026-11-13'], [['2026-10-01', '309.6'], ['2026-09-01', '309.0']])
  assert.equal(await fred('k', f.get).actual(cpi), null)
  assert.equal(f.urls.filter(u => u.includes('observations')).length, 0)
})

test('an API error is thrown, never read as a missing value', async () => {
  const get: Get = async () => ({ ok: false, status: 429, json: async () => ({}) })
  await assert.rejects(fred('k', get).actual(cpi), /fred series\/vintagedates 429/)
})
