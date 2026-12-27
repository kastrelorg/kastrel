import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BaseError, formatEther, getAddress, HttpRequestError, isAddress, parseEther, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { FACTORY, ROBINHOOD } from '../src/robinhood.ts'
import { bridge, hyperEvm } from './bridge.ts'
import { client, deployment, factoryAddress, verify } from './factory.ts'
import { tryout } from './tryout.ts'

/*
 * A throwaway account that deploys the factory and tries it with a little real money. Windows only.
 *
 *   node scripts/deployer.ts create                      makes the key once, prints the address to fund
 *   node scripts/deployer.ts status                      address, balances, what the deployment costs now
 *   node scripts/deployer.ts bridge [0.02]               HYPE on HyperEVM to ETH on Robinhood Chain, same address
 *   node scripts/deployer.ts deploy [--guardian 0x...]   sends it and checks the result; safe to run again
 *   node scripts/deployer.ts tryout [--out]              a wallet of its own, 0.0003 ETH through it and back out; --out: only out
 *
 * The key lives outside the repo, encrypted by Windows for this user on this computer (DPAPI), and is
 * never printed. Without --guardian this account becomes the guardian and can hand the role on later.
 */

const DIR = process.env.KASTREL_KEYS ?? join(process.env.LOCALAPPDATA ?? homedir(), 'kastrel')
const KEY = join(DIR, 'deployer.json')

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
  const call = deployment(guardian)
  const [gas, fees, balance, chainId] = await Promise.all([client.estimateGas({ account: from, ...call }), client.estimateFeesPerGas(), client.getBalance({ address: from }), client.getChainId()])
  if (chainId !== ROBINHOOD.id) throw new Error(`The RPC answers for chain ${chainId}, not Robinhood Chain.`)
  const limit = (gas * 12n) / 10n
  return { call, limit, fees, balance, most: limit * fees.maxFeePerGas }
}

async function status() {
  const { address } = account()
  const [waiting, there] = await Promise.all([hyperEvm.getBalance({ address }), client.getCode({ address: factoryAddress(address) })])
  // once the factory is there, sending it again can only fail, so there is no cost to work out
  if (there) return console.log(`Address   ${address}\nHyperEVM  ${formatEther(waiting)} HYPE\nRobinhood ${formatEther(await client.getBalance({ address }))} ETH\nFactory   ${factoryAddress(address)}, already there`)
  const p = await plan(address, address)
  console.log(`Address   ${address}\nHyperEVM  ${formatEther(waiting)} HYPE\nRobinhood ${formatEther(p.balance)} ETH\nCosts     ${formatEther(p.most)} ETH at most\n${p.balance >= p.most ? 'Enough to deploy.' : 'Not enough yet.'}`)
}

async function deploy(guardian?: string) {
  if (guardian !== undefined && !isAddress(guardian)) throw new Error('That guardian is not an address.')
  const me = account()
  const boss = guardian ? getAddress(guardian) : me.address
  const address = factoryAddress(boss)
  if (await client.getCode({ address })) return console.log('Already there, checked again', await verify(boss))
  // a contract's nonce starts at 1 and goes up with each contract it makes
  if (FACTORY && FACTORY !== address && (await client.getTransactionCount({ address: FACTORY })) > 1) throw new Error(`The factory at ${FACTORY} has made wallets already, and the app would stop showing them.`)
  const p = await plan(me.address, boss)
  if (p.balance < p.most) throw new Error(`${me.address} has ${formatEther(p.balance)} ETH and needs up to ${formatEther(p.most)}.`)
  if (p.most > parseEther('0.002')) throw new Error(`It would cost ${formatEther(p.most)} ETH, far more than expected. Nothing was sent.`)
  const nonce = await client.getTransactionCount({ address: me.address })
  const raw = await me.signTransaction({ type: 'eip1559', chainId: ROBINHOOD.id, nonce, ...p.call, gas: p.limit, maxFeePerGas: p.fees.maxFeePerGas, maxPriorityFeePerGas: p.fees.maxPriorityFeePerGas })
  const tx = await client.sendRawTransaction({ serializedTransaction: raw })
  console.log(`Guardian ${boss}\nSent     ${tx}`)
  console.log('Deployed and checked', await verify(boss, tx))
}

const [what, flag, value] = process.argv.slice(2)
try {
  if (what === 'create') create()
  else if (what === 'status') await status()
  else if (what === 'bridge' && /^(0?\.\d{1,18}|[1-9]\d{0,2}(\.\d{1,18})?)$/.test(flag ?? '0.02')) await bridge(account(), parseEther(flag ?? '0.02'))
  else if (what === 'deploy' && (flag === undefined || (flag === '--guardian' && value))) await deploy(value)
  else if (what === 'tryout' && (flag === undefined || flag === '--out')) await tryout(account(), flag === '--out')
  else throw new Error('Use: create, status, bridge [amount], deploy [--guardian 0x...], or tryout [--out]')
} catch (e) {
  console.error((e as { shortMessage?: string }).shortMessage ?? (e as Error).message)
  // which question the node did not answer, and why. Not its address: that can hold a key.
  const http = e instanceof BaseError ? e.walk(x => x instanceof HttpRequestError) : null
  if (http instanceof HttpRequestError) console.error(`${(http.body as { method?: string } | undefined)?.method ?? 'request'}, status ${http.status ?? 'none'}: ${http.details}`)
  process.exitCode = 1
}
