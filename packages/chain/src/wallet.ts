import {
  decodeEventLog, encodeAbiParameters, encodeFunctionData, getAbiItem, keccak256, toEventSelector, zeroAddress,
  type Address, type Hex,
} from 'viem'
import { WALLET_ABI } from './abi.ts'

/** v4's currency for the chain's gas token: the zero address. On Elysium that is HYPE. */
export const NATIVE: Address = zeroAddress

export interface PoolKey {
  currency0: Address
  currency1: Address
  fee: number
  tickSpacing: number
  hooks: Address
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** v4 orders a pool's two currencies by address, so native HYPE (zero) is always currency0. */
export function poolKey(a: Address, b: Address, fee: number, tickSpacing: number, hooks: Address = zeroAddress): PoolKey {
  if (same(a, b)) throw new Error('a pool needs two different currencies')
  const [currency0, currency1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a]
  return { currency0, currency1, fee, tickSpacing, hooks }
}

const POOL_KEY = [{
  type: 'tuple',
  components: [
    { name: 'currency0', type: 'address' },
    { name: 'currency1', type: 'address' },
    { name: 'fee', type: 'uint24' },
    { name: 'tickSpacing', type: 'int24' },
    { name: 'hooks', type: 'address' },
  ],
}] as const

/** keccak256(abi.encode(key)): v4's PoolId. The wallet's allowlist is keyed by pool manager, then by this. */
export function poolId(key: PoolKey): Hex {
  return keccak256(encodeAbiParameters(POOL_KEY, [key]))
}

/** The swap direction for selling `currency` in this pool. */
export function sellsZero(key: PoolKey, currency: Address): boolean {
  if (same(currency, key.currency0)) return true
  if (same(currency, key.currency1)) return false
  throw new Error(`${currency} is not in this pool`)
}

/**
 * Output at the pool's current price, less the LP fee (in pips, millionths). It ignores price impact,
 * so it is an upper bound: with `minOut` below it, a swap that moves the price too far reverts.
 */
export function spotOut(sqrtPriceX96: bigint, zeroForOne: boolean, amountIn: bigint, lpFeePips: number): bigint {
  if (sqrtPriceX96 <= 0n) throw new Error('pool has no price')
  const p2 = sqrtPriceX96 * sqrtPriceX96
  const gross = zeroForOne ? (amountIn * p2) >> 192n : (amountIn << 192n) / p2
  return (gross * BigInt(1_000_000 - lpFeePips)) / 1_000_000n
}

/** The least output to accept, `slippageBps` under the quote. Throws when that rounds to nothing: the wallet refuses a zero minimum. */
export function minOut(quoted: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new Error('slippage must be whole basis points under 10000')
  const min = (quoted * BigInt(10_000 - slippageBps)) / 10_000n
  if (min === 0n) throw new Error('amount too small to swap with a real minimum')
  return min
}

/** `deadline` is in unix seconds: the swap does nothing after it. */
export function swapCall(manager: Address, key: PoolKey, sell: Address, amountIn: bigint, min: bigint, deadline: bigint): Hex {
  return encodeFunctionData({ abi: WALLET_ABI, functionName: 'swap', args: [manager, key, sellsZero(key, sell), amountIn, min, deadline] })
}

export function withdrawCall(currency: Address, to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: WALLET_ABI, functionName: 'withdraw', args: [currency, to, amount] })
}

// ---- relayed owner actions (EIP-712)

export const RELAY_TYPES = {
  Relay: [
    { name: 'data', type: 'bytes' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const

/** What the owner signs so anyone can submit `data` for them. `nonce` is the wallet's current nonce. */
export function relayTypedData(wallet: Address, chainId: number, data: Hex, nonce: bigint, deadline: bigint) {
  return {
    domain: { name: 'KastrelWallet', version: '1', chainId, verifyingContract: wallet },
    types: RELAY_TYPES,
    primaryType: 'Relay' as const,
    message: { data, nonce, deadline },
  }
}

export function relayCall(data: Hex, deadline: bigint, signature: Hex): Hex {
  return encodeFunctionData({ abi: WALLET_ABI, functionName: 'relay', args: [data, deadline, signature] })
}

// ---- events the indexer reads

const tracked = ['NativeReceived', 'Withdrawn', 'Swapped'] as const

/** topic0 of the wallet events that move money: deposits of HYPE, the owner's withdrawals, swaps. */
export const WALLET_TOPICS = Object.fromEntries(
  tracked.map(name => [name, toEventSelector(getAbiItem({ abi: WALLET_ABI, name }))]),
) as Record<(typeof tracked)[number], Hex>

export type WalletEvent =
  | { name: 'NativeReceived'; from: Address; amount: bigint }
  | { name: 'Withdrawn'; currency: Address; to: Address; amount: bigint }
  | { name: 'Swapped'; by: Address; currencyIn: Address; currencyOut: Address; amountIn: bigint; amountOut: bigint }

/** Decodes one of the tracked events, addresses lowercased; null for any other log. */
export function decodeWalletLog(log: { topics: string[]; data: string }): WalletEvent | null {
  if (!tracked.some(n => same(WALLET_TOPICS[n], log.topics[0] ?? ''))) return null
  const e = decodeEventLog({ abi: WALLET_ABI, topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex })
  const args = Object.fromEntries(Object.entries(e.args).map(([k, v]) => [k, typeof v === 'string' ? v.toLowerCase() : v]))
  return { name: e.eventName, ...args } as WalletEvent
}
