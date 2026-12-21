import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Get } from '@kastrel/market'
import { fillActuals, memoryCalendar, refreshCalendar } from '../src/calendar.ts'

const row = (title: string, date: string, impact = 'High') => ({ title, country: 'USD', date, impact, forecast: '0.2%', previous: '0.3%' })
const serve = (body: unknown, status = 200): Get => async () => ({ ok: status === 200, status, json: async () => body })

test('a refresh replaces the week, so a moved release does not show twice', async () => {
  const store = memoryCalendar()
  await refreshCalendar(serve([row('CPI m/m', '2026-12-10T08:30:00-05:00'), row('PPI m/m', '2026-12-11T08:30:00-05:00')]), store)
  // PPI moved to the next day
  await refreshCalendar(serve([row('CPI m/m', '2026-12-10T08:30:00-05:00'), row('PPI m/m', '2026-12-12T08:30:00-05:00')]), store)
  const all = await store.between(0, Infinity)
  assert.deepEqual(all.map(e => `${e.title} ${new Date(e.at).toISOString().slice(0, 10)}`), ['CPI m/m 2026-12-10', 'PPI m/m 2026-12-12'])
})

test('a failed or empty feed throws and leaves the stored week alone', async () => {
  const store = memoryCalendar()
  await refreshCalendar(serve([row('CPI m/m', '2026-12-10T08:30:00-05:00')]), store)
  await assert.rejects(refreshCalendar(serve({}, 429), store), /calendar feed 429/)
  await assert.rejects(refreshCalendar(serve([]), store), /no events/)
  assert.equal((await store.between(0, Infinity)).length, 1)
})

test('actuals are filled for past mapped releases and survive the next refresh', async () => {
  const store = memoryCalendar()
  const feed = serve([row('CPI m/m', '2026-12-10T08:30:00-05:00'), row('Flash Manufacturing PMI', '2026-12-10T09:45:00-05:00', 'Medium'), row('PPI m/m', '2026-12-18T08:30:00-05:00')])
  await refreshCalendar(feed, store)
  const asked: string[] = []
  const now = Date.UTC(2026, 11, 12)
  const n = await fillActuals(async e => (asked.push(e.title), { raw: '0.4%', n: 0.4, unit: '%' }), store, now)
  assert.equal(n, 1)
  // PMI has no free source and PPI is still ahead, so only CPI was asked for
  assert.deepEqual(asked, ['CPI m/m'])
  await refreshCalendar(feed, store)
  const cpi = (await store.between(0, Infinity)).find(e => e.title === 'CPI m/m')!
  assert.equal(cpi.actual?.raw, '0.4%')
})
