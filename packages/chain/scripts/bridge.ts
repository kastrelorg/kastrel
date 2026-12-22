import { setTimeout as wait } from 'node:timers/promises'
import { createPublicClient, encodeFunctionData, formatEther, http, keccak256, parseAbi, type PrivateKeyAccount } from 'viem'
import { ELYSIUM } from '../src/elysium.ts'
import { client as elysium } from './factory.ts'

/*
 * HYPE from HyperEVM to the same address on Elysium, through the chain's own bridge.
 * Addresses from elysium.kinetiq.xyz/docs/contract-addresses, checked again on chain before every use.
 * Plain deposits took 21 and 25 seconds when measured on 2026-12-22. The way back takes about a day.
 */

const HYPEREVM = 999
const INBOX = '0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff'
const BRIDGE = '0x503D572157113fAaaD4DbeD2647Bb10b949216B6'
const ROLLUP = '0x508C173dFe5F737B3493195Bf785d71fA76fD217'
const ABI = parseAbi(['function bridge() view returns (address)', 'function rollup() view returns (address)', 'function chainId() view returns (uint256)', 'function allowedDelayedInboxes(address) view returns (bool)', 'function depositEth() payable returns (uint256)'])

export const hyperEvm = createPublicClient({ transport: http(process.env.HYPEREVM_RPC_URL ?? 'https://rpc.hyperliquid.xyz/evm', { timeout: 30_000, retryCount: 5, retryDelay: 1000 }) })

async function check() {
  const [here, bridge, rollup, there, allowed] = await Promise.all([
    hyperEvm.getChainId(),
    hyperEvm.readContract({ address: INBOX, abi: ABI, functionName: 'bridge' }),
    hyperEvm.readContract({ address: BRIDGE, abi: ABI, functionName: 'rollup' }),
    hyperEvm.readContract({ address: ROLLUP, abi: ABI, functionName: 'chainId' }),
    hyperEvm.readContract({ address: BRIDGE, abi: ABI, functionName: 'allowedDelayedInboxes', args: [INBOX] }),
  ])
  if (here !== HYPEREVM || bridge !== BRIDGE || rollup !== ROLLUP || there !== BigInt(ELYSIUM.id) || !allowed) throw new Error('The bridge contracts are not the ones this script knows. Nothing was sent.')
}

/** Moves `amount`. What is left stays on HyperEVM, where it is quick to send anywhere. */
export async function bridge(me: PrivateKeyAccount, amount: bigint) {
  await check()
  const { address } = me
  const data = encodeFunctionData({ abi: ABI, functionName: 'depositEth' })
  const [has, before, fees, nonce] = await Promise.all([hyperEvm.getBalance({ address }), elysium.getBalance({ address }), hyperEvm.estimateFeesPerGas(), hyperEvm.getTransactionCount({ address })])
  if (before >= amount) return console.log(`Elysium already holds ${formatEther(before)} HYPE. Nothing was sent.`)
  if (has <= amount) throw new Error(`HyperEVM holds ${formatEther(has)} HYPE, which is not more than the ${formatEther(amount)} to move.`)
  const gas = ((await hyperEvm.estimateGas({ account: address, to: INBOX, data, value: amount })) * 13n) / 10n
  if (has < amount + gas * fees.maxFeePerGas) throw new Error(`HyperEVM holds ${formatEther(has)} HYPE, too little for ${formatEther(amount)} and the fee.`)
  const raw = await me.signTransaction({ type: 'eip1559', chainId: HYPEREVM, nonce, to: INBOX, data, value: amount, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas })
  console.log(`Moving ${formatEther(amount)} HYPE to Elysium: ${keccak256(raw)}`)
  const hash = await hyperEvm.sendRawTransaction({ serializedTransaction: raw })
  const receipt = await hyperEvm.waitForTransactionReceipt({ hash, timeout: 90_000 })
  if (receipt.status !== 'success') throw new Error('HyperEVM refused the deposit. Only the fee is gone.')
  for (let i = 0; i < 60; i++) {
    const now = await elysium.getBalance({ address })
    if (now >= before + amount) return console.log(`Arrived. Elysium holds ${formatEther(now)} HYPE.`)
    await wait(3000)
  }
  throw new Error('The bridge took the deposit, but it has not arrived after three minutes. Look again later with status.')
}
