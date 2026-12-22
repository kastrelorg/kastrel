import { createPublicClient, decodeAbiParameters, encodeDeployData, formatEther, formatUnits, http, parseAbi, parseAbiItem, parseEther, type Hash } from 'viem'
import { ELYSIUM, HYPE_USDC, POOL_MANAGERS, USDC } from '../src/elysium.ts'
import type { PoolKey } from '../src/wallet.ts'
import { build } from './solidity.ts'

/*
 * The life of a wallet against Elysium as it is right now, inside one eth_call: nothing is signed,
 * sent or kept. Run it before every deployment.
 */

const client = createPublicClient({ chain: ELYSIUM, transport: http(process.env.ELYSIUM_RPC_URL, { timeout: 30_000 }) })
const amount = parseEther('0.01')
const sender = '0x00000000000000000000000000000000000a11ce'

const swapEvent = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)')
const initEvent = parseAbiItem('event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)')

/** The launchpad pool that traded most in the last few minutes, so the probe always meets a live one. */
async function busiestLaunchPool(): Promise<PoolKey> {
  const head = await client.getBlockNumber()
  const logs = await client.getLogs({ address: POOL_MANAGERS[1], event: swapEvent, fromBlock: head - 3000n, toBlock: head })
  const count = new Map<Hash, number>()
  for (const { args } of logs) count.set(args.id!, (count.get(args.id!) ?? 0) + 1)
  const [id] = [...count].sort((a, b) => b[1] - a[1])[0] ?? []
  if (!id) throw new Error('no swaps on the second pool manager in the last 3000 blocks')
  const [made] = await client.getLogs({ address: POOL_MANAGERS[1], event: initEvent, args: { id }, fromBlock: 0n, toBlock: head })
  const { currency0, currency1, fee, tickSpacing, hooks } = made.args as Required<typeof made.args>
  return { currency0, currency1, fee, tickSpacing, hooks }
}

const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const launch = await busiestLaunchPool()
const [chainId, symbol, usdcSymbol, usdcDecimals] = await Promise.all([
  client.getChainId(),
  client.readContract({ address: launch.currency1, abi: erc20, functionName: 'symbol' }),
  client.readContract({ address: USDC, abi: erc20, functionName: 'symbol' }),
  client.readContract({ address: USDC, abi: erc20, functionName: 'decimals' }),
])
if (chainId !== ELYSIUM.id) throw new Error(`connected to chain ${chainId}`)

const { MainnetProbe } = build().contracts
const data = encodeDeployData({ abi: MainnetProbe.abi, bytecode: MainnetProbe.bytecode, args: [POOL_MANAGERS, [HYPE_USDC, launch], amount] })
const out = await client.call({ account: sender, data, value: amount * 2n, stateOverride: [{ address: sender, balance: parseEther('10') }] })
if (!out.data) throw new Error('the probe returned nothing')
const [r] = decodeAbiParameters([{
  type: 'tuple',
  components: [
    { name: 'wallet', type: 'address' }, { name: 'bought0', type: 'uint256' }, { name: 'back0', type: 'uint256' }, { name: 'bought1', type: 'uint256' }, { name: 'back1', type: 'uint256' },
    { name: 'withdrawn', type: 'uint256' }, { name: 'predicted', type: 'bool' }, { name: 'agentWithdrew', type: 'bool' }, { name: 'pausedStops', type: 'bool' },
  ],
}], out.data)

console.log(`deposit             ${formatEther(amount * 2n)} HYPE`)
console.log(`HYPE to ${usdcSymbol} and back ${formatEther(amount)} HYPE -> ${formatUnits(r.bought0, usdcDecimals)} ${usdcSymbol} -> ${formatEther(r.back0)} HYPE`)
console.log(`HYPE to ${symbol} and back ${formatEther(amount)} HYPE -> ${formatEther(r.bought1)} ${symbol} -> ${formatEther(r.back1)} HYPE`)
console.log(`owner withdrew      ${formatEther(r.withdrawn)} HYPE`)
const checks = { 'address known in advance': r.predicted, 'agent cannot withdraw': !r.agentWithdrew, 'pause stops the agent': r.pausedStops, 'everything withdrawn': r.withdrawn === r.back0 + r.back1 }
for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
if (!Object.values(checks).every(Boolean)) process.exitCode = 1
