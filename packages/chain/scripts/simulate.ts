import { decodeAbiParameters, encodeDeployData, formatEther, formatUnits, parseAbi, parseEther, zeroAddress } from 'viem'
import { ETH_USDG, POOL_MANAGER, ROBINHOOD, USDG } from '../src/robinhood.ts'
import { client } from './factory.ts'
import { build } from './solidity.ts'

/*
 * The life of a wallet against Robinhood Chain as it is right now, inside one eth_call: nothing is
 * signed, sent or kept. It goes through every pool the app may use. Run it before every deployment.
 */

const amount = parseEther('0.01')
const sender = '0x00000000000000000000000000000000000a11ce'
const total = amount * BigInt(ETH_USDG.length)

const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const [chainId, symbol, decimals] = await Promise.all([
  client.getChainId(),
  client.readContract({ address: USDG, abi: erc20, functionName: 'symbol' }),
  client.readContract({ address: USDG, abi: erc20, functionName: 'decimals' }),
])
if (chainId !== ROBINHOOD.id) throw new Error(`connected to chain ${chainId}`)

// what a hook may do is written in the last bits of its address: v4's four "returns delta" flags would let it take from a swap
for (const k of ETH_USDG) if (k.hooks !== zeroAddress && BigInt(k.hooks) & 0b1111n) throw new Error(`the hook ${k.hooks} may change what a swap pays`)

const { MainnetProbe } = build().contracts
const data = encodeDeployData({ abi: MainnetProbe.abi, bytecode: MainnetProbe.bytecode, args: [POOL_MANAGER, ETH_USDG, amount] })
const out = await client.call({ account: sender, data, value: total, stateOverride: [{ address: sender, balance: parseEther('10') }] })
if (!out.data) throw new Error('the probe returned nothing')
const [r] = decodeAbiParameters([{
  type: 'tuple',
  components: [
    { name: 'wallet', type: 'address' }, { name: 'bought', type: 'uint256[]' }, { name: 'back', type: 'uint256[]' },
    { name: 'withdrawn', type: 'uint256' }, { name: 'predicted', type: 'bool' }, { name: 'agentWithdrew', type: 'bool' }, { name: 'pausedStops', type: 'bool' },
  ],
}], out.data)

console.log(`deposit        ${formatEther(total)} ETH`)
ETH_USDG.forEach((k, i) => console.log(`pool ${i + 1}, ${k.hooks === zeroAddress ? 'no hook' : `hook ${k.hooks.slice(0, 8)}`}  ${formatEther(amount)} ETH -> ${formatUnits(r.bought[i], decimals)} ${symbol} -> ${formatEther(r.back[i])} ETH`))
console.log(`owner withdrew ${formatEther(r.withdrawn)} ETH`)
const checks = { 'address known in advance': r.predicted, 'agent cannot withdraw': !r.agentWithdrew, 'pause stops the agent': r.pausedStops, 'everything withdrawn': r.withdrawn === r.back.reduce((a, b) => a + b, 0n) }
for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
if (!Object.values(checks).every(Boolean)) process.exitCode = 1
