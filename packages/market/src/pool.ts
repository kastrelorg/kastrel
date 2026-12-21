/*
 * KASTR has no external price feed we trust, so its mark comes from the pool itself. Spot is read
 * every block; the mark is a time-weighted average, which a single large swap cannot drag far.
 */

/** Price of token0 in token1 from a v3/v4 slot0 sqrtPriceX96, adjusted for decimals. */
export function priceFromSqrtX96(sqrtPriceX96: bigint, decimals0: number, decimals1: number): number {
  const ratio = Number(sqrtPriceX96) / 2 ** 96
  return ratio * ratio * 10 ** (decimals0 - decimals1)
}

export const priceFromTick = (tick: number, decimals0: number, decimals1: number): number =>
  1.0001 ** tick * 10 ** (decimals0 - decimals1)

/** Average tick between two reads of the pool's tick accumulator, rounded down like the oracle library does. */
export function twapTick(cumulativeStart: bigint, cumulativeEnd: bigint, seconds: number): number {
  const delta = cumulativeEnd - cumulativeStart
  const span = BigInt(seconds)
  let tick = delta / span
  if (delta < 0n && delta % span !== 0n) tick--
  return Number(tick)
}

/**
 * Uniswap v4 pools keep no price oracle (v3 did), so the worker samples spot every block and
 * averages it here. Each sample holds until the next one, which is how an on-chain TWAP weighs time.
 */
export function createTwap(windowMs: number) {
  const samples: { t: number; price: number }[] = []
  return {
    push(price: number, t: number) {
      if (samples.length && t <= samples.at(-1)!.t) return
      samples.push({ t, price })
      // keep one sample older than the window: it covers the window's opening stretch
      while (samples.length > 2 && samples[1].t <= t - windowMs) samples.shift()
    },
    value(now: number): number | null {
      if (!samples.length) return null
      const start = now - windowMs
      let area = 0
      let span = 0
      for (let i = 0; i < samples.length; i++) {
        const from = Math.max(samples[i].t, start)
        const to = i + 1 < samples.length ? samples[i + 1].t : now
        if (to <= from) continue
        area += samples[i].price * (to - from)
        span += to - from
      }
      return span > 0 ? area / span : samples.at(-1)!.price
    },
  }
}

/**
 * The TWAP is the mark. When spot runs further from it than `maxDeviation`, someone is likely
 * pushing the pool, so the market halts: no opens, no liquidations, until the two converge.
 */
export function markFromPool(spot: number, twap: number, maxDeviation = 0.05): { mark: number; halted: boolean } {
  return { mark: twap, halted: Math.abs(spot - twap) / twap > maxDeviation }
}
