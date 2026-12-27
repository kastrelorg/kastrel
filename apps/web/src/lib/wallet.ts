import { decodeWalletLog, eitherOf, ETH_USDG, FACTORY, FACTORY_ABI, FACTORY_BLOCK, LOG_SPAN, minOut, NATIVE, patient, ROBINHOOD, sellsZero, SPARE_RPC, swapCall, USDG, WALLET_ABI, walletFor, withdrawCall, type PoolKey } from '@kastrel/chain'
import { createPublicClient, encodeFunctionData, erc20Abi, formatUnits, getAbiItem, getAddress, http, maxUint256, numberToHex, parseUnits, zeroAddress, type Address, type Hash, type Hex } from 'viem'
import { decimal } from './amount.ts'
import { ctxs } from './live.ts'
import { saved } from './saved.ts'
import { signal } from './signal.ts'
import { MAX_COST, SLIPPAGE_BPS } from './swap-rules.ts'

/*
 * The user's own wallet contract on Robinhood Chain. Their browser wallet holds the key and signs everything;
 * this only reads the chain and asks. Nothing here runs, or shows an address, before there is a factory.
 */

interface Provider {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>
  on?(event: string, fn: (x: never) => void): void
  removeListener?(event: string, fn: (x: never) => void): void
}
export interface Injected { id: string; name: string; provider: Provider }

export const TOKENS = { ETH: { address: NATIVE, decimals: 18, shown: 5 }, USDG: { address: USDG as Address, decimals: 6, shown: 2 } } as const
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
/** ETH a deposit leaves behind, so there is gas for the withdrawal */
const GAS_LEFT = parseUnits('0.0002', 18)

export const injected = signal<Injected[]>([])
/** false until every wallet in the browser had its chance to say it is there */
export const searched = signal(false)
export const me = signal<Me | null>(null)
/** what is being waited for, in words */
export const working = signal<string | null>(null)
export const trouble = signal<string | null>(null)

// The spare one turns away whoever asks a lot at once, so it gets more tries. It is never asked for logs:
// it only has those of the last few minutes.
const client = createPublicClient({ chain: ROBINHOOD, transport: eitherOf(http(undefined, { timeout: 10_000, retryCount: 1 }), patient(http(SPARE_RPC, { timeout: 10_000, retryCount: 2, retryDelay: 800, methods: { exclude: ['eth_getLogs'] } }))) })
let used: Injected | null = null
/** Goes up whenever another account, or none, takes over. An answer asked for before that is dropped. */
let era = 0
/** what waits for the step that is running now */
let after: (() => void) | null = null

// ---- amounts

/** Rounded down: a balance must never look bigger than it is. */
export function show(x: bigint, token: Token): string {
  const { decimals, shown } = TOKENS[token]
  const cut = 10n ** BigInt(decimals - shown)
  return Number(formatUnits((x / cut) * cut, decimals)).toLocaleString('en-US', { maximumFractionDigits: shown })
}

export type Kind = 'deposit' | 'swap' | 'withdraw'
export const most = (m: Me, kind: Kind, token: Token): bigint => {
  if (kind !== 'deposit') return m.inside[token]
  const has = m.outside[token]
  return token !== 'ETH' ? has : has > GAS_LEFT ? has - GAS_LEFT : 0n
}

/** What was typed as base units, or why not. */
export function amountOf(text: string, token: Token, max: bigint): { amount: bigint } | { why: string } {
  const t = decimal(text, true)
  if (t === null) return { why: 'Write the amount with one dot or comma for the decimals and nothing else, such as 1250 or 0.5.' }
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
  era++
  me.set(null)
  const read = () => void step('Reading your wallet', () => load(getAddress(first)))
  if (working.get()) after = read
  else read()
}

function use(w: Injected) {
  used?.provider.removeListener?.('accountsChanged', accountsChanged)
  era++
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

/** The wallet connected earlier in this browser, picked up without asking the user anything. */
export async function recall(): Promise<Me | null> {
  if (me.get()) {
    await refresh()
    return me.get()
  }
  if (!saved(KEY)) return null
  const stop = discover()
  for (let i = 0; i < 100 && !me.get() && (!searched.get() || working.get()); i++) await new Promise(r => setTimeout(r, 100))
  stop()
  return me.get()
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
  era++
  after = null
  used = null
  localStorage.removeItem(KEY)
  me.set(null)
  trouble.set(null)
}

// ---- reading

async function held(who: Address): Promise<Held> {
  const [ETH, usdg] = await Promise.all([client.getBalance({ address: who }), client.readContract({ address: TOKENS.USDG.address, abi: erc20Abi, functionName: 'balanceOf', args: [who] })])
  return { ETH, USDG: usdg }
}

async function load(owner: Address) {
  const mine = era
  const put = (m: Me) => { if (mine === era) me.set(m) }
  const found = await client.readContract({ address: FACTORY!, abi: FACTORY_ABI, functionName: 'walletOf', args: [owner] })
  if (found === zeroAddress) return put({ owner, wallet: null, inside: { ETH: 0n, USDG: 0n }, outside: await held(owner) })
  // people send money to this address, so it is worked out here and never taken from a node
  if (found !== walletFor(owner)) throw new Error('The network gave another address for your wallet than the right one, so it is not shown. Try again later.')
  const [inside, outside] = await Promise.all([held(found), held(owner)])
  put({ owner, wallet: found, inside, outside })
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

/** Something may have moved, and nobody here can tell yet. */
class Unsure extends Error {}

interface RpcError { code?: number; message?: string; shortMessage?: string; data?: { originalError?: { code?: number } } }
const codeOf = (e: RpcError) => e.data?.originalError?.code ?? e.code

export function plainly(e: unknown): string {
  const x = e as RpcError
  if (codeOf(x) === 4001) return 'You declined it in your wallet. Nothing was sent.'
  if (codeOf(x) === -32002) return 'Your wallet is already asking you something. Open it first.'
  if (/InsufficientOutput/.test(x.message ?? '')) return 'That amount is too small to swap.'
  const text = x.shortMessage ?? x.message ?? String(e)
  if (/insufficient funds|exceeds the balance/i.test(text)) return 'This account has too little ETH on Robinhood Chain for the network fee.'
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
    const next = after
    after = null
    next?.()
  }
}

async function onRobinhood(p: Provider) {
  const chainId = numberToHex(ROBINHOOD.id)
  if ((await p.request({ method: 'eth_chainId' })) === chainId) return
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
  } catch (e) {
    if (codeOf(e as RpcError) !== 4902) throw e
    await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId, chainName: ROBINHOOD.name, nativeCurrency: ROBINHOOD.nativeCurrency, rpcUrls: ROBINHOOD.rpcUrls.default.http, blockExplorerUrls: [ROBINHOOD.blockExplorers.default.url] }] })
  }
  // some wallets add a network without moving to it
  if ((await p.request({ method: 'eth_chainId' })) !== chainId) throw new Error('Switch your wallet to Robinhood Chain first.')
}

async function send(m: Me, tx: { to: Address; data?: Hex; value?: bigint }) {
  if (!used) throw new Error('Connect your wallet first.')
  working.set('Switching to Robinhood Chain')
  await onRobinhood(used.provider)
  // tried on the chain first: something that would fail never reaches the user's wallet
  await client.call({ account: m.owner, ...tx })
  working.set('Confirm it in your wallet')
  // the wallet checks the chain id again: the network can change between our look and the signature
  const hash = (await used.provider.request({ method: 'eth_sendTransaction', params: [{ from: m.owner, to: tx.to, chainId: numberToHex(ROBINHOOD.id), ...(tx.data && { data: tx.data }), ...(tx.value && { value: numberToHex(tx.value) }) }] })) as Hash
  working.set('Waiting for Robinhood Chain')
  let other = false
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000, onReplaced: r => { other = r.reason !== 'repriced' } }).catch(e => {
    console.error(e)
    throw new Unsure('It was sent, but Robinhood Chain has not confirmed it yet. Look at your balances in a minute, before you try again.')
  })
  if (other) throw new Error('It was cancelled or replaced in your wallet app, so it did not happen.')
  if (receipt.status !== 'success') throw new Error('Robinhood Chain refused the transaction. Nothing moved.')
  // it happened, whatever the next read says
  await load(m.owner).catch(e => console.warn('balances did not refresh', e))
  return receipt.logs
}

export const create = (m: Me) => step('Preparing', async () => void (await send(m, { to: FACTORY!, data: encodeFunctionData({ abi: FACTORY_ABI, functionName: 'create', args: [m.owner] }) })))

/** Deposits go from the connected account into its wallet; withdrawals always go back to that account. */
export const moveFunds = (m: Me, kind: 'deposit' | 'withdraw', token: Token, amount: bigint) => step('Preparing', async () => {
  const { address } = TOKENS[token]
  const wallet = m.wallet!
  if (kind === 'withdraw') await send(m, { to: wallet, data: withdrawCall(address, m.owner, amount) })
  else await send(m, token === 'ETH' ? { to: wallet, value: amount } : { to: address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [wallet, amount] }) })
})

// ---- swaps, inside the wallet and through whichever pool pays most

const PRICE_AGE = 30_000
/** seconds a signed swap stays good for, in case it gets stuck on the way */
const GOOD_FOR = 600n

export interface Quote { sell: Token; amount: bigint; pool: PoolKey; gets: bigint; atLeast: bigint; cost: number; slippageBps: number }

export const buys = (sell: Token): Token => (sell === 'ETH' ? 'USDG' : 'ETH')
export const whole = (x: bigint, t: Token) => Number(formatUnits(x, TOKENS[t].decimals))

/** The share of its value a swap loses with ETH at `ethUsd`. Below zero when the pool pays more than that. */
export function costOf(sell: Token, amount: bigint, gets: bigint, ethUsd: number): number {
  const worth = (x: bigint, t: Token) => whole(x, t) * (t === 'ETH' ? ethUsd : 1)
  return 1 - worth(gets, buys(sell)) / worth(amount, sell)
}
/** Why not, in words. Asked this way round so that a cost nobody could work out is a no. */
export const tooDear = (cost: number) => (cost <= MAX_COST ? null : `The pool would take ${(cost * 100).toFixed(1)}% off the Hyperliquid price, and ${MAX_COST * 100}% is the limit here. Try a smaller amount.`)

export function ethPrice(): number | null {
  const c = ctxs.ETH.get()
  return c && Date.now() - c.at < PRICE_AGE ? c.mid : null
}

/** The pool that pays most. One that refuses is left out, unless they all do. */
export function bestOf<T extends { gets: bigint }>(answers: PromiseSettledResult<T>[]): T {
  const good: T[] = []
  for (const a of answers) {
    if (a.status === 'fulfilled') good.push(a.value)
    else console.warn('a pool gave no price', a.reason)
  }
  // the last pool has no hook, so its reason is about the swap itself
  if (!good.length) throw (answers.at(-1) as PromiseRejectedResult).reason
  return good.reduce((a, b) => (b.gets > a.gets ? b : a))
}

/** Runs the real swap in every pool on the chain as it is now, without sending it, so fee and price impact are in the answer. */
export async function quote(m: Me, sell: Token, amount: bigint, slippageBps = SLIPPAGE_BPS): Promise<Quote> {
  const { pool, gets } = bestOf(await Promise.allSettled(ETH_USDG.map(async pool => {
    const { result } = await client.simulateContract({ account: m.owner, address: m.wallet!, abi: WALLET_ABI, functionName: 'swap', args: [pool, sellsZero(pool, TOKENS[sell].address), amount, 1n, maxUint256] })
    return { pool, gets: result }
  })))
  // a pool can be pushed off the market for a moment, and only a second price shows that
  const usd = ethPrice()
  if (!usd) throw new Error('There is no live ETH price to check the pool against. Try again in a moment.')
  return { sell, amount, pool, gets, atLeast: minOut(gets, slippageBps), cost: costOf(sell, amount, gets, usd), slippageBps }
}

/** unsure: it was sent, and what became of it is not known */
export type Swapped = { got: bigint } | { why: string; unsure: boolean }

async function signSwap(m: Me, q: Quote): Promise<bigint> {
  const [now, { timestamp }] = await Promise.all([quote(m, q.sell, q.amount, q.slippageBps), client.getBlock()])
  if (now.gets < q.atLeast) throw new Error('The price moved since that quote. Nothing was sent.')
  const dear = tooDear(now.cost)
  if (dear) throw new Error(dear)
  // the price may have gone their way since, and then the old minimum gives that away
  const least = now.atLeast > q.atLeast ? now.atLeast : q.atLeast
  const logs = await send(m, { to: m.wallet!, data: swapCall(now.pool, TOKENS[q.sell].address, q.amount, least, timestamp + GOOD_FOR) })
  const done = logs.filter(l => l.address.toLowerCase() === m.wallet!.toLowerCase()).map(decodeWalletLog).find(e => e?.name === 'Swapped')
  if (done?.name !== 'Swapped') throw new Unsure('The swap went through, but its result could not be read. Look at your balances.')
  return done.amountOut
}

/** Has the owner sign the quoted swap. When it did not work, the reason is in `trouble` too. */
export async function swap(m: Me, q: Quote): Promise<Swapped> {
  let end: Swapped = { why: 'Your wallet is busy with something else. Nothing was sent.', unsure: false }
  await step('Checking the price', async () => {
    try {
      end = { got: await signSwap(m, q) }
    } catch (e) {
      end = { why: plainly(e), unsure: e instanceof Unsure }
      throw e
    }
  })
  return end
}

// ---- what happened in the wallet, from the chain itself

export interface Entry { id: string; tx: Hash; at: number; kind: Kind; token: Token; amount: bigint; got?: bigint }

const tokenAt = (address: string) => (Object.keys(TOKENS) as Token[]).find(t => TOKENS[t].address.toLowerCase() === address.toLowerCase())

/** how many entries are worth listing, and how many stretches of blocks are read at once to find them */
const LISTED = 20
const AT_ONCE = 4
type Found = Omit<Entry, 'at'> & { block: bigint; index: number }

/** The blocks from `first` to `last` in stretches the node answers for, newest first. */
export function spans(first: bigint, last: bigint, size = LOG_SPAN): { fromBlock: bigint; toBlock: bigint }[] {
  const out: { fromBlock: bigint; toBlock: bigint }[] = []
  for (let to = last; to >= first; to -= size) out.push({ fromBlock: to - size + 1n > first ? to - size + 1n : first, toBlock: to })
  return out
}

const times = new Map<bigint, number>()
/** The logs here carry no time of their own. */
async function timeOf(block: bigint): Promise<number> {
  const at = times.get(block) ?? Number((await client.getBlock({ blockNumber: block })).timestamp) * 1000
  times.set(block, at)
  return at
}

/** The newest entries, as many as are shown. */
export async function activity(wallet: Address): Promise<Entry[]> {
  const all = spans(FACTORY_BLOCK, await client.getBlockNumber())
  const found: Found[] = []
  for (let i = 0; i < all.length && found.length < LISTED; i += AT_ONCE) found.push(...(await Promise.all(all.slice(i, i + AT_ONCE).map(s => entriesIn(wallet, s)))).flat())
  found.sort((a, b) => Number(b.block - a.block) || b.index - a.index)
  return Promise.all(found.slice(0, LISTED).map(async ({ block, index: _, ...e }) => ({ ...e, at: await timeOf(block) })))
}

async function entriesIn(wallet: Address, range: { fromBlock: bigint; toBlock: bigint }): Promise<Found[]> {
  const [own, paidIn] = await Promise.all([
    client.getLogs({ address: wallet, ...range }),
    client.getLogs({ address: TOKENS.USDG.address, event: getAbiItem({ abi: erc20Abi, name: 'Transfer' }), args: { to: wallet }, ...range }),
  ])
  const out: Found[] = []
  const swaps = new Set<Hash>()
  const add = (l: (typeof own)[number], e: Pick<Entry, 'kind' | 'amount' | 'got'> & { token?: Token }) => {
    // anyone can send dust to a public address, and a list full of zeros hides what matters
    if (e.token && e.amount > 0n && (e.kind !== 'deposit' || show(e.amount, e.token) !== '0')) out.push({ ...e, token: e.token, id: `${l.transactionHash}-${l.logIndex}`, tx: l.transactionHash, block: l.blockNumber, index: l.logIndex })
  }
  for (const l of own) {
    const e = decodeWalletLog(l)
    if (e?.name === 'NativeReceived') add(l, { kind: 'deposit', token: 'ETH', amount: e.amount })
    else if (e?.name === 'Withdrawn') add(l, { kind: 'withdraw', token: tokenAt(e.currency), amount: e.amount })
    else if (e?.name === 'Swapped') {
      swaps.add(l.transactionHash)
      add(l, { kind: 'swap', token: tokenAt(e.currencyIn), amount: e.amountIn, got: e.amountOut })
    }
  }
  // the pool paying out a swap is not a deposit
  for (const l of paidIn) if (!swaps.has(l.transactionHash)) add(l, { kind: 'deposit', token: 'USDG', amount: l.args.value ?? 0n })
  return out
}
