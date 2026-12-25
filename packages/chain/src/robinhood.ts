import { defineChain, getContractAddress, padHex, zeroAddress, type Address, type Hash } from 'viem'
import deployed from '../deployments/robinhood.json' with { type: 'json' }
import type { PoolKey } from './wallet.ts'

/** Robinhood Chain mainnet: an Arbitrum chain that settles to Ethereum, gas paid in ETH. Chain id confirmed with eth_chainId. */
export const ROBINHOOD = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://robinhoodchain.blockscout.com' } },
})

/** Asked when the first one does not answer. Its log queries reach back 1,000 blocks only, so it is for balances and calls. */
export const SPARE_RPC = 'https://4663.rpc.thirdweb.com'
/** The most blocks the public RPC lets one eth_getLogs span: about two weeks. */
export const LOG_SPAN = 10_000_000n

/** Uniswap's own v4 deployment. Its code is the canonical PoolManager byte for byte, apart from its own address (docs/RESEARCH.md). */
export const POOL_MANAGER = '0x8366a39CC670B4001A1121B8F6A443A643e40951'

/** Paxos' dollar, the stablecoin most pools here are quoted in. 6 decimals. */
export const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'

/** Written by scripts/factory.ts. Null until the factory is on chain, and nothing may show a deposit address before that. */
export const FACTORY = deployed.factory as Address | null
/** No wallet is older than this, so nobody has to search the chain from its first block. */
export const FACTORY_BLOCK = BigInt(deployed.block ?? 0)

/**
 * The address of `owner`'s wallet, worked out here. People send money to it, so it never comes from
 * a node alone: one that lies would be handing out an address of its own.
 */
export function walletFor(owner: Address): Address {
  if (!FACTORY) throw new Error('there is no factory yet')
  return getContractAddress({ opcode: 'CREATE2', from: FACTORY, salt: padHex(owner, { size: 32 }), bytecodeHash: deployed.walletCodeHash as Hash | null as Hash })
}

/** v4's mark for a fee that the pool's hook sets on every swap. */
export const DYNAMIC_FEE = 0x800000

/**
 * The ETH/USDG pools a swap may go through; the app asks all of them and takes the best answer. The
 * two deep ones have a hook. By the flags in its address such a hook can set the fee or refuse the
 * swap, and has no way to take from it. The third is a plain pool, for when both refuse.
 */
export const ETH_USDG: readonly PoolKey[] = [
  { currency0: zeroAddress, currency1: USDG, fee: DYNAMIC_FEE, tickSpacing: 10, hooks: '0x06a889870C8f83640D6816319f72e2aA579b6080' },
  { currency0: zeroAddress, currency1: USDG, fee: DYNAMIC_FEE, tickSpacing: 1, hooks: '0x987E330F00B79864a07FE81dFaC344D0078ABCC0' },
  { currency0: zeroAddress, currency1: USDG, fee: 100, tickSpacing: 1, hooks: zeroAddress },
]
