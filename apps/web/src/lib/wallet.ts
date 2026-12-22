import { ELYSIUM, FACTORY, FACTORY_ABI, NATIVE, USDC, WALLET_ABI, withdrawCall } from '@kastrel/chain'
import { createPublicClient, encodeFunctionData, erc20Abi, formatUnits, getAddress, http, numberToHex, parseUnits, zeroAddress, type Address, type Hash, type Hex } from 'viem'
import { saved } from './saved.ts'
import { signal } from './signal.ts'

/*
 * The user's own wallet contract on Elysium. Their browser wallet holds the key and signs everything;
 * this only reads the chain and asks. Nothing here runs, or shows an address, before there is a factory.
 */

interface Provider {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>
  on?(event: string, fn: (x: never) => void): void
  removeListener?(event: string, fn: (x: never) => void): void
}
export interface Injected { id: string; name: string; provider: Provider }

export const TOKENS = { HYPE: { address: NATIVE, decimals: 18, shown: 5 }, USDC: { address: USDC as Address, decimals: 6, shown: 2 } } as const
export type Token = keyof typeof TOKENS
export type Held = Record<Token, bigint>
export interface Me {
  owner: Address
  /** null until the owner created one */
  wallet: Address | null
  inside: Held
  outside: Held
}

const KEY = 'kastrel.wallet.v1'
/** HYPE a deposit leaves behind, so there is gas for the withdrawal */
const GAS_LEFT = parseUnits('0.002', 18)

export const injected = signal<Injected[]>([])
/** false until every wallet in the browser had its chance to say it is there */
export const searched = signal(false)
export const me = signal<Me | null>(null)
/** what is being waited for, in words */
export const working = signal<string | null>(null)
export const trouble = signal<string | null>(null)

const client = createPublicClient({ chain: ELYSIUM, transport: http(undefined, { timeout: 20_000 }) })
let used: Injected | null = null

// ---- amounts

/** Rounded down: a balance must never look bigger than it is. */
export function show(x: bigint, token: Token): string {
  const { decimals, shown } = TOKENS[token]
  const cut = 10n ** BigInt(decimals - shown)
  return Number(formatUnits((x / cut) * cut, decimals)).toLocaleString('en-US', { maximumFractionDigits: shown })
}

export type Kind = 'deposit' | 'withdraw'
export const most = (m: Me, kind: Kind, token: Token): bigint => {
  if (kind === 'withdraw') return m.inside[token]
  const has = m.outside[token]
  return token !== 'HYPE' ? has : has > GAS_LEFT ? has - GAS_LEFT : 0n
}

/** What was typed as base units, or why not. */
export function amountOf(text: string, token: Token, max: bigint): { amount: bigint } | { why: string } {
  const t = text.trim().replace(/,/g, '')
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return { why: 'Enter an amount in plain numbers.' }
  const { decimals } = TOKENS[token]
  if ((t.split('.')[1] ?? '').length > decimals) return { why: `${token} has ${decimals} decimals at most.` }
  const amount = parseUnits(t, decimals)
  if (amount === 0n) return { why: 'Enter an amount above zero.' }
  return amount > max ? { why: `You can move ${show(max, token)} ${token} at most.` } : { amount }
}

// ---- finding and connecting

type Announced = CustomEvent<{ info: { rdns: string; name: string }; provider: Provider }>

/** Asks every wallet extension to introduce itself (EIP-6963), and picks up the last one used. */
export function discover(): () => void {
  const add = (w: Injected) => {
    if (injected.get().some(x => x.id === w.id)) return
    injected.update(l => [...l, w])
    if (!used && saved(KEY) === w.id) void resume(w)
  }
  const heard = (e: Event) => {
    const { info, provider } = (e as Announced).detail
    add({ id: info.rdns, name: info.name.slice(0, 40), provider })
  }
  addEventListener('eip6963:announceProvider', heard)
  dispatchEvent(new Event('eip6963:requestProvider'))
  const t = setTimeout(() => {
    const old = (window as { ethereum?: Provider }).ethereum
    if (!injected.get().length && old) add({ id: 'injected', name: 'Browser wallet', provider: old })
    searched.set(true)
  }, 400)
  return () => {
    clearTimeout(t)
    removeEventListener('eip6963:announceProvider', heard)
  }
}

const accountsChanged = (list: never) => {
  const [first] = list as string[]
  if (!first) return disconnect()
  me.set(null)
  void step('Reading your wallet', () => load(getAddress(first)))
}

function use(w: Injected) {
  used?.provider.removeListener?.('accountsChanged', accountsChanged)
  used = w
  w.provider.on?.('accountsChanged', accountsChanged)
}

async function resume(w: Injected) {
  try {
    const [first] = (await w.provider.request({ method: 'eth_accounts' })) as string[]
    if (!first) return
    use(w)
    await step('Reading your wallet', () => load(getAddress(first)))
  } catch (e) {
    console.error(e)
  }
}

export const connect = (w: Injected) => step('Waiting for your wallet', async () => {
  const [first] = (await w.provider.request({ method: 'eth_requestAccounts' })) as string[]
  if (!first) throw new Error('Your wallet shared no account.')
  use(w)
  localStorage.setItem(KEY, w.id)
  working.set('Reading your wallet')
  await load(getAddress(first))
})

export function disconnect() {
  used?.provider.removeListener?.('accountsChanged', accountsChanged)
  used = null
  localStorage.removeItem(KEY)
  me.set(null)
  trouble.set(null)
}

// ---- reading

async function held(who: Address): Promise<Held> {
  const [HYPE, usdc] = await Promise.all([client.getBalance({ address: who }), client.readContract({ address: TOKENS.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [who] })])
  return { HYPE, USDC: usdc }
}

async function load(owner: Address) {
  const found = await client.readContract({ address: FACTORY!, abi: FACTORY_ABI, functionName: 'walletOf', args: [owner] })
  if (found === zeroAddress) return me.set({ owner, wallet: null, inside: { HYPE: 0n, USDC: 0n }, outside: await held(owner) })
  const [boss, inside, outside] = await Promise.all([client.readContract({ address: found, abi: WALLET_ABI, functionName: 'owner' }), held(found), held(owner)])
  // people send money to this address, so it has to say itself that this key owns it
  if (boss !== owner) throw new Error('The wallet found for this account belongs to another key, so its address is not shown.')
  me.set({ owner, wallet: found, inside, outside })
}

/** Quietly, on a timer. The numbers on screen stay as they were when it fails. */
export async function refresh() {
  const m = me.get()
  if (!m || working.get()) return
  try {
    await load(m.owner)
  } catch (e) {
    console.warn('balances did not refresh', e)
  }
}

// ---- asking the user's wallet to sign

interface RpcError { code?: number; message?: string; shortMessage?: string; data?: { originalError?: { code?: number } } }
const codeOf = (e: RpcError) => e.data?.originalError?.code ?? e.code

function plainly(e: unknown): string {
  const x = e as RpcError
  if (codeOf(x) === 4001) return 'You declined it in your wallet. Nothing was sent.'
  if (codeOf(x) === -32002) return 'Your wallet is already asking you something. Open it first.'
  const text = x.shortMessage ?? x.message ?? String(e)
  if (/insufficient funds|exceeds the balance/i.test(text)) return 'This account has too little HYPE on Elysium for the network fee.'
  return text.split('\n')[0].slice(0, 200)
}

async function step(what: string, go: () => Promise<void>): Promise<boolean> {
  if (working.get()) return false
  working.set(what)
  trouble.set(null)
  try {
    await go()
    return true
  } catch (e) {
    console.error(e)
    trouble.set(plainly(e))
    return false
  } finally {
    working.set(null)
  }
}

async function onElysium(p: Provider) {
  const chainId = numberToHex(ELYSIUM.id)
  if ((await p.request({ method: 'eth_chainId' })) === chainId) return
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
  } catch (e) {
    if (codeOf(e as RpcError) !== 4902) throw e
    await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId, chainName: ELYSIUM.name, nativeCurrency: ELYSIUM.nativeCurrency, rpcUrls: ELYSIUM.rpcUrls.default.http, blockExplorerUrls: [ELYSIUM.blockExplorers.default.url] }] })
  }
  // some wallets add a network without moving to it
  if ((await p.request({ method: 'eth_chainId' })) !== chainId) throw new Error('Switch your wallet to Elysium first.')
}

async function send(m: Me, tx: { to: Address; data?: Hex; value?: bigint }) {
  if (!used) throw new Error('Connect your wallet first.')
  working.set('Switching to Elysium')
  await onElysium(used.provider)
  // tried on the chain first: something that would fail never reaches the user's wallet
  await client.call({ account: m.owner, ...tx })
  working.set('Confirm it in your wallet')
  const hash = (await used.provider.request({ method: 'eth_sendTransaction', params: [{ from: m.owner, to: tx.to, ...(tx.data && { data: tx.data }), ...(tx.value && { value: numberToHex(tx.value) }) }] })) as Hash
  working.set('Waiting for Elysium')
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 })
  if (receipt.status !== 'success') throw new Error('Elysium refused the transaction. Nothing moved.')
  await load(m.owner)
}

export const create = (m: Me) => step('Preparing', () => send(m, { to: FACTORY!, data: encodeFunctionData({ abi: FACTORY_ABI, functionName: 'create', args: [m.owner] }) }))

/** Deposits go from the connected account into its wallet; withdrawals always go back to that account. */
export const moveFunds = (m: Me, kind: Kind, token: Token, amount: bigint) => step('Preparing', () => {
  const { address } = TOKENS[token]
  const wallet = m.wallet!
  if (kind === 'withdraw') return send(m, { to: wallet, data: withdrawCall(address, m.owner, amount) })
  return send(m, token === 'HYPE' ? { to: wallet, value: amount } : { to: address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [wallet, amount] }) })
})
