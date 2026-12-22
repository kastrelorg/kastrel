import { defineChain, getContractAddress, padHex, zeroAddress, type Address, type Hash } from 'viem'
import deployed from '../deployments/elysium.json' with { type: 'json' }
import type { PoolKey } from './wallet.ts'

/** Elysium mainnet: an Arbitrum Nitro chain that settles to HyperEVM, gas paid in HYPE. Chain id confirmed with eth_chainId. */
export const ELYSIUM = defineChain({
  id: 99901,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
  blockExplorers: { default: { name: 'Elysium explorer', url: 'https://elysium.kinetiq.xyz/explorer' } },
})

/**
 * The two Uniswap v4 PoolManagers with real volume there, found from swap logs (docs/RESEARCH.md):
 * the first holds HYPE/USDC, the second the launchpad tokens. A factory is fixed to both.
 */
export const POOL_MANAGERS = ['0xe2e105d3f7209a9da11f83ccf3e7398a753823f1', '0x5c54a7293d96b11a29a0256ee8dfdbc3059637da'] as const

export const USDC = '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65'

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
  return getContractAddress({ opcode: 'CREATE2', from: FACTORY, salt: padHex(owner, { size: 32 }), bytecodeHash: deployed.walletCodeHash as Hash })
}

/** The busiest HYPE/USDC pool: no hook, 0.3% fee, on the first manager. */
export const HYPE_USDC: PoolKey = { currency0: zeroAddress, currency1: USDC, fee: 3000, tickSpacing: 60, hooks: zeroAddress }
