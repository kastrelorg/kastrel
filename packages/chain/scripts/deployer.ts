import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { formatEther, getAddress, isAddress, keccak256, parseEther, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { ELYSIUM, FACTORY } from '../src/elysium.ts'
import { bridge, hyperEvm } from './bridge.ts'
import { client, initCode, verify } from './factory.ts'

/*
 * A throwaway account for the one transaction that deploys the factory. Windows only.
 *
 *   node scripts/deployer.ts create                      makes the key once, prints the address to fund
 *   node scripts/deployer.ts status                      address, balances, what the deployment costs now
 *   node scripts/deployer.ts bridge [0.01]               HYPE from HyperEVM to Elysium, same address
 *   node scripts/deployer.ts deploy [--guardian 0x...]   sends it and checks the result
 *
 * The key lives outside the repo, encrypted by Windows for this user on this computer (DPAPI), and is
 * never printed. Without --guardian this account becomes the guardian and can hand the role on later.
 */

const DIR = process.env.KASTREL_KEYS ?? join(process.env.LOCALAPPDATA ?? homedir(), 'kastrel')
const KEY = join(DIR, 'deployer.json')
/** the signed transaction, so a second try sends the same one again and never a second factory */
const SIGNED = join(DIR, 'factory.tx')

function dpapi(way: 'Protect' | 'Unprotect', text: string): string {
  const bytes = way === 'Protect' ? '[Text.Encoding]::UTF8.GetBytes($t)' : '[Convert]::FromBase64String($t)'
  const back = way === 'Protect' ? '[Convert]::ToBase64String($r)' : '[Text.Encoding]::UTF8.GetString($r)'
  // through stdin: arguments are visible to every other program
  const p = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd().Trim(); $r=[Security.Cryptography.ProtectedData]::${way}(${bytes},$null,'CurrentUser'); [Console]::Out.Write(${back})`], { input: text, encoding: 'utf8' })
  if (p.status !== 0 || !p.stdout) throw new Error(`Windows could not ${way.toLowerCase()} the key.`)
  return p.stdout
}

function account() {
  if (!existsSync(KEY)) throw new Error('There is no deployer yet. Run: node scripts/deployer.ts create')
  const kept = JSON.parse(readFileSync(KEY, 'utf8')) as { address: Address; key: string }
  const a = privateKeyToAccount(dpapi('Unprotect', kept.key) as Hex)
  if (a.address !== kept.address) throw new Error('The stored key does not belong to the stored address.')
  return a
}

function create() {
  if (existsSync(KEY)) return console.log(`Already there: ${account().address}`)
  mkdirSync(DIR, { recursive: true })
  const key = generatePrivateKey()
  const { address } = privateKeyToAccount(key)
  // never over an existing file: that could be a funded account
  writeFileSync(KEY, `${JSON.stringify({ address, key: dpapi('Protect', key), made: new Date().toISOString() }, null, 2)}\n`, { flag: 'wx' })
  // read back from disk before anyone sends money to it
  console.log(`Created: ${account().address}`)
}

async function plan(from: Address, guardian: Address) {
  const data = initCode(guardian)
  const [gas, fees, balance, chainId] = await Promise.all([client.estimateGas({ account: from, data }), client.estimateFeesPerGas(), client.getBalance({ address: from }), client.getChainId()])
  if (chainId !== ELYSIUM.id) throw new Error(`The RPC answers for chain ${chainId}, not Elysium.`)
  const limit = (gas * 12n) / 10n
  return { data, limit, fees, balance, most: limit * fees.maxFeePerGas }
}

async function status() {
  const { address } = account()
  const [p, waiting] = await Promise.all([plan(address, address), hyperEvm.getBalance({ address })])
  console.log(`Address  ${address}\nHyperEVM ${formatEther(waiting)} HYPE\nElysium  ${formatEther(p.balance)} HYPE\nCosts    ${formatEther(p.most)} HYPE at most\n${p.balance >= p.most ? 'Enough to deploy.' : 'Not enough yet.'}`)
}

async function deploy(guardian?: string) {
  if (FACTORY) throw new Error(`A factory is already deployed at ${FACTORY}.`)
  if (guardian !== undefined && !isAddress(guardian)) throw new Error('That guardian is not an address.')
  const me = account()
  if (!existsSync(SIGNED)) {
    const boss = guardian ? getAddress(guardian) : me.address
    const p = await plan(me.address, boss)
    if (p.balance < p.most) throw new Error(`${me.address} has ${formatEther(p.balance)} HYPE and needs up to ${formatEther(p.most)}.`)
    if (p.most > parseEther('0.05')) throw new Error(`It would cost ${formatEther(p.most)} HYPE, far more than expected. Nothing was sent.`)
    const nonce = await client.getTransactionCount({ address: me.address })
    const raw = await me.signTransaction({ type: 'eip1559', chainId: ELYSIUM.id, nonce, data: p.data, gas: p.limit, maxFeePerGas: p.fees.maxFeePerGas, maxPriorityFeePerGas: p.fees.maxPriorityFeePerGas })
    writeFileSync(SIGNED, raw, { flag: 'wx' })
    console.log(`Guardian ${boss}`)
  }
  const raw = readFileSync(SIGNED, 'utf8') as Hex
  const tx = keccak256(raw)
  try {
    await client.sendRawTransaction({ serializedTransaction: raw })
  } catch (e) {
    // it may have arrived the first time; only the receipt tells
    if (!(await client.getTransactionReceipt({ hash: tx }).catch(() => null))) throw e
  }
  console.log(`Sent ${tx}`)
  console.log('Deployed and checked', await verify(tx))
}

const [what, flag, value] = process.argv.slice(2)
try {
  if (what === 'create') create()
  else if (what === 'status') await status()
  else if (what === 'bridge' && /^(0?\.\d{1,18}|[1-9]\d{0,2}(\.\d{1,18})?)$/.test(flag ?? '0.01')) await bridge(account(), parseEther(flag ?? '0.01'))
  else if (what === 'deploy' && (flag === undefined || (flag === '--guardian' && value))) await deploy(value)
  else throw new Error('Use: create, status, bridge [amount], or deploy [--guardian 0x...]')
} catch (e) {
  console.error((e as { shortMessage?: string }).shortMessage ?? (e as Error).message)
  process.exitCode = 1
}
