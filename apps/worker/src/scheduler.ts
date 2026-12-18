import { fundingRate } from '@kestrel/paper-engine'
import type { Writer } from './writer.ts'

/** Runs `fn` at the top of every period (hourly by default), aligned to the clock, not to when the process started. */
export function every(periodMs: number, fn: () => Promise<void>, now = Date.now): () => void {
  let timer: ReturnType<typeof setTimeout>
  let stopped = false
  const arm = () => {
    timer = setTimeout(async () => {
      try {
        await fn()
      } catch (err) {
        console.error('scheduled job failed', err)
      }
      if (!stopped) arm()
    }, periodMs - (now() % periodMs))
  }
  arm()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

/** Hourly paper funding from each market's long/short skew: the crowded side pays. */
export async function settleFunding(writer: Writer, markets: string[]): Promise<Map<string, number>> {
  const rates = new Map<string, number>()
  for (const market of markets) {
    let long = 0
    let short = 0
    for (const p of writer.venue.state.positions.values()) {
      if (p.market !== market) continue
      if (p.side === 'long') long += p.qty * p.entry
      else short += p.qty * p.entry
    }
    const rate = fundingRate(long, short)
    rates.set(market, rate)
    if (rate !== 0) await writer.submit({ kind: 'funding', market, rate })
  }
  return rates
}
