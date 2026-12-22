import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPublicClient, encodeDeployData, getAddress, http, type Address, type Hash } from 'viem'
import { FACTORY_ABI } from '../src/abi.ts'
import { ELYSIUM, POOL_MANAGERS } from '../src/elysium.ts'
import { build } from './solidity.ts'

/* What both ways of deploying share: the code to put on chain, and the check that exactly that code landed. */

const FILE = join(import.meta.dirname, '..', 'deployments', 'elysium.json')
const { contracts, solc } = build({ tests: false })
const factory = contracts.KastrelWalletFactory

export const client = createPublicClient({ chain: ELYSIUM, transport: http(process.env.ELYSIUM_RPC_URL, { timeout: 30_000 }) })
export const initCode = (guardian: Address) => encodeDeployData({ abi: factory.abi, bytecode: factory.bytecode, args: [...POOL_MANAGERS, guardian] })

/** The code on chain must be this code, immutables included. Only then is the address written down for the app. */
export async function verify(tx: Hash) {
  const receipt = await client.waitForTransactionReceipt({ hash: tx, timeout: 90_000 })
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('The transaction did not create a contract.')
  const address = getAddress(receipt.contractAddress)
  const read = (functionName: 'poolManager' | 'launchPoolManager' | 'guardian') => client.readContract({ address, abi: FACTORY_ABI, functionName }) as Promise<Address>
  const [code, first, second, guardian] = await Promise.all([client.getCode({ address }), read('poolManager'), read('launchPoolManager'), read('guardian')])
  const { data: expected } = await client.call({ account: guardian, data: initCode(guardian) })
  if (!code || code !== expected) throw new Error(`The code at ${address} is not the compiled factory.`)
  if (first.toLowerCase() !== POOL_MANAGERS[0] || second.toLowerCase() !== POOL_MANAGERS[1]) throw new Error('The factory has other pool managers.')
  const out = { factory: address, guardian, tx, block: Number(receipt.blockNumber), solc }
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`)
  return out
}
