import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { concat, createPublicClient, encodeDeployData, getContractAddress, http, padHex, parseAbiItem, type Address, type Hash } from 'viem'
import { FACTORY_ABI } from '../src/abi.ts'
import { LOG_SPAN, POOL_MANAGER, ROBINHOOD } from '../src/robinhood.ts'
import { patient } from '../src/rpc.ts'
import { build } from './solidity.ts'

/*
 * What both ways of deploying share: the transaction, the address it leads to, and the check that
 * exactly this code landed there.
 *
 * The factory goes through the CREATE2 deployer that sits at the same address on every chain. Its
 * address then follows from its code and guardian alone: sending the transaction twice cannot make a
 * second factory, and the same one can be put on another chain later, to get back what was sent to a
 * wallet address there by mistake.
 */

const FILE = join(import.meta.dirname, '..', 'deployments', 'robinhood.json')
const PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C'
const SALT = padHex('0x', { size: 32 })
const { contracts, solc } = build({ tests: false })
const factory = contracts.KastrelWalletFactory

// public nodes refuse a burst of questions, so they go out one by one
let next = 0
const pace = async () => {
  const at = (next = Math.max(next + 400, Date.now()))
  await new Promise(r => setTimeout(r, at - Date.now()))
}
export const client = createPublicClient({ chain: ROBINHOOD, transport: patient(http(process.env.ROBINHOOD_RPC_URL, { timeout: 30_000, retryCount: 5, retryDelay: 1000, onFetchRequest: pace })) })
const initCode = (guardian: Address) => encodeDeployData({ abi: factory.abi, bytecode: factory.bytecode, args: [POOL_MANAGER, guardian] })

export const deployment = (guardian: Address) => ({ to: PROXY, data: concat([SALT, initCode(guardian)]) }) as const
export const factoryAddress = (guardian: Address) => getContractAddress({ opcode: 'CREATE2', from: PROXY, salt: SALT, bytecode: initCode(guardian) })

/** Only when the code on chain is this code, immutables included, is the address written down for the app. */
export async function verify(guardian: Address, tx?: Hash) {
  if (tx) {
    const { status } = await client.waitForTransactionReceipt({ hash: tx, timeout: 90_000 })
    if (status !== 'success') throw new Error('The transaction failed. Nothing was deployed.')
  }
  const address = factoryAddress(guardian)
  const head = await client.getBlockNumber()
  const [code, { data: expected }, made] = await Promise.all([
    client.getCode({ address }),
    client.call({ account: guardian, data: initCode(guardian) }),
    // the constructor names the guardian, so its first event is the deployment itself
    client.getLogs({ address, event: parseAbiItem('event GuardianSet(address indexed guardian)'), fromBlock: head > LOG_SPAN ? head - LOG_SPAN + 1n : 0n, toBlock: head }),
  ])
  if (!code || code !== expected || !made.length) throw new Error(`The code at ${address} is not the compiled factory.`)
  const walletCodeHash = await client.readContract({ address, abi: FACTORY_ABI, functionName: 'walletCodeHash' })
  const out = { factory: address, walletCodeHash, guardian, tx: made[0].transactionHash, block: Number(made[0].blockNumber), solc }
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`)
  return out
}
