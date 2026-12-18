import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { client, INTERVAL_MS, type Candle, type Fetch, type Interval } from '@kestrel/market'

const DIR = new URL('../data/', import.meta.url)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// Hyperliquid allows 1200 weight a minute per IP. Budget 900 and pace every call to its weight.
const BUDGET_PER_MIN = 900
let fetches = 0
const paced: Fetch = async (url, init) => {
  if (fetches++ > 0) await sleep(1000)
  const r = await (fetch as unknown as Fetch)(url, init)
  const body = await r.json()
  const rows = Array.isArray(body) ? body.length : 0
  const type = JSON.parse(init.body).type
  const weight = 20 + (type === 'candleSnapshot' ? Math.ceil(rows / 60) : Math.ceil(rows / 20))
  await sleep((weight / BUDGET_PER_MIN) * 60_000)
  return { ok: r.ok, status: r.status, json: async () => body }
}
const hl = client(paced)

async function cached<T>(name: string, refresh: boolean, load: () => Promise<T>): Promise<T> {
  const file = new URL(name, DIR)
  if (!refresh) {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as T
    } catch {
      // not cached yet
    }
  }
  const data = await load()
  await mkdir(DIR, { recursive: true })
  await writeFile(file, JSON.stringify(data))
  return data
}

/** The most recent 5000 candles, which is all the API serves per interval. */
export async function loadCandles(coin: string, interval: Interval, refresh = false): Promise<Candle[]> {
  const rows = await cached(`${coin}-${interval}.json`, refresh, () => hl.candles(coin, interval, Date.now() - 5000 * INTERVAL_MS[interval]))
  if (rows.length < 500) throw new Error(`only ${rows.length} ${interval} candles for ${coin}`)
  return rows
}

export async function loadFunding(coin: string, from: number, refresh = false): Promise<{ time: number; rate: number }[]> {
  const rows = await cached(`${coin}-funding.json`, refresh, () => hl.funding(coin, from))
  if (!rows.length) throw new Error(`no funding history for ${coin}`)
  return rows
}
