import { defineChain } from 'viem'

/** Elysium mainnet: an Arbitrum Nitro chain that settles to HyperEVM, gas paid in HYPE. Chain id confirmed with eth_chainId. */
export const ELYSIUM = defineChain({
  id: 99901,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
})
