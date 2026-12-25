import { createTwap, markFromPool, priceFromSqrtX96 } from '@kastrel/market'
import { ammBook, type Quote } from '@kastrel/paper-engine'
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem'
import type { Rpc } from './rpc.ts'

/*
 * KASTR's paper price comes from its own pool on Robinhood Chain. Spot and liquidity are read every block
 * from Uniswap v4's StateView; the mark is our own 5 minute TWAP of spot, since v4 keeps no oracle.
 * Not yet run against a live pool: the token and pool do not exist yet.
 */

export const STATE_VIEW = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)',
])

export interface PoolConfig {
  stateView: Hex
  poolId: Hex
  decimals0: number
  decimals1: number
  /** true when KASTR is token1, so the pool price must be inverted */
  invert: boolean
  twapMs: number
  maxDeviation: number
}

/**
 * Pool state in USD. `quoteUsd` is the USD price of the token KASTR is paired with (1 for USDG,
 * the Hyperliquid mid for ETH). L is rescaled so the virtual book is sized in USD too.
 */
export function poolQuoteUsd(sqrtPriceX96: bigint, liquidity: bigint, cfg: Pick<PoolConfig, 'decimals0' | 'decimals1' | 'invert'>, quoteUsd: number) {
  let price = priceFromSqrtX96(sqrtPriceX96, cfg.decimals0, cfg.decimals1)
  if (cfg.invert) price = 1 / price
  const human = Number(liquidity) / 10 ** ((cfg.decimals0 + cfg.decimals1) / 2)
  return { price: price * quoteUsd, liquidity: human * Math.sqrt(quoteUsd) }
}

export function kastrWatcher(rpc: Rpc, cfg: PoolConfig, quoteUsd: () => number | undefined) {
  const twap = createTwap(cfg.twapMs)
  const call = async (functionName: 'getSlot0' | 'getLiquidity') => {
    const data = await rpc.call<Hex>('eth_call', [{ to: cfg.stateView, data: encodeFunctionData({ abi: STATE_VIEW, functionName, args: [cfg.poolId] }) }, 'latest'])
    return decodeFunctionResult({ abi: STATE_VIEW, functionName, data })
  }

  /** One read. Returns null when the paired token has no price yet; never a made-up quote. */
  return async function read(now = Date.now()): Promise<Quote | null> {
    const usd = quoteUsd()
    if (!usd) return null
    const [slot0, liquidity] = await Promise.all([call('getSlot0'), call('getLiquidity')])
    const sqrt = (slot0 as readonly [bigint, number, number, number])[0]
    const pool = poolQuoteUsd(sqrt, liquidity as bigint, cfg, usd)
    twap.push(pool.price, now)
    const mark = markFromPool(pool.price, twap.value(now)!, cfg.maxDeviation)
    return { spot: pool.price, mark: mark.mark, ts: now, halted: mark.halted, book: ammBook(pool.price, pool.liquidity) }
  }
}
