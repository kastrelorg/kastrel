import { setTimeout as wait } from 'node:timers/promises'
import { createPublicClient, formatEther, http, keccak256, parseEther, slice, type Address, type Hex, type PrivateKeyAccount } from 'viem'
import { ROBINHOOD } from '../src/robinhood.ts'
import { client as robinhood } from './factory.ts'

/*
 * HYPE on HyperEVM to ETH at the same address on Robinhood Chain, through Relay. It exists to pay for
 * the factory with what the deployer has left there, so it only takes small amounts.
 *
 * Relay's API writes the transaction. It is signed only when it goes to Relay's deposit contract, from
 * this account, with exactly this amount, and when the ETH is promised to this account.
 */

const HYPEREVM = 999
const NATIVE = '0x0000000000000000000000000000000000000000'
const DEPOSITORY = '0x4cd00e387622c35bddb9b4c962c136462338bc31'
/** depositNative(address depositor, bytes32 id) */
const DEPOSIT = '0x49290c1c'
const MOST = parseEther('0.1')
/** what may be lost on the way, fees included */
const WORST = 0.1

export const hyperEvm = createPublicClient({ transport: http(process.env.HYPEREVM_RPC_URL ?? 'https://rpc.hyperliquid.xyz/evm', { timeout: 30_000, retryCount: 5, retryDelay: 1000 }) })

export interface Quote {
  message?: string
  steps?: { kind: string; items: { data: { from: Address; to: Address; data: Hex; value: string; chainId: number } }[] }[]
  details?: { recipient: Address; currencyIn: { amountUsd: string }; currencyOut: { amountUsd: string; minimumAmount: string; currency: { chainId: number; address: Address } } }
}

const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase()

/** The one transaction to sign, or an error when anything in the answer is not what was asked for. */
export function checked(q: Quote, me: Address, amount: bigint): { to: Address; data: Hex; least: bigint; lost: number } {
  const items = (q.steps ?? []).flatMap(s => (s.kind === 'transaction' ? s.items : [null]))
  const tx = items[0]?.data
  const d = q.details
  if (items.length !== 1 || !tx || !d) throw new Error(`Relay gave no plain quote. ${q.message ?? ''}`.trim())
  const right = same(tx.to, DEPOSITORY) && same(tx.from, me) && tx.chainId === HYPEREVM && BigInt(tx.value) === amount
    && tx.data.length === 2 + 2 * (4 + 64) && slice(tx.data, 0, 4) === DEPOSIT && same(slice(tx.data, 16, 36), me)
    && same(d.recipient, me) && d.currencyOut.currency.chainId === ROBINHOOD.id && same(d.currencyOut.currency.address, NATIVE)
  if (!right) throw new Error('Relay answered with something other than what was asked. Nothing was sent.')
  return { to: tx.to, data: tx.data, least: BigInt(d.currencyOut.minimumAmount), lost: 1 - Number(d.currencyOut.amountUsd) / Number(d.currencyIn.amountUsd) }
}

async function quote(me: Address, amount: bigint) {
  const r = await fetch('https://api.relay.link/quote', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ user: me, recipient: me, originChainId: HYPEREVM, destinationChainId: ROBINHOOD.id, originCurrency: NATIVE, destinationCurrency: NATIVE, amount: String(amount), tradeType: 'EXACT_INPUT' }),
  })
  return checked((await r.json()) as Quote, me, amount)
}

/** Moves `amount`. What is left stays on HyperEVM. */
export async function bridge(me: PrivateKeyAccount, amount: bigint) {
  const { address } = me
  if (amount > MOST) throw new Error(`This is for small amounts, ${formatEther(MOST)} HYPE at most.`)
  const [chainId, has, before, fees, nonce, q] = await Promise.all([hyperEvm.getChainId(), hyperEvm.getBalance({ address }), robinhood.getBalance({ address }), hyperEvm.estimateFeesPerGas(), hyperEvm.getTransactionCount({ address }), quote(address, amount)])
  if (chainId !== HYPEREVM) throw new Error(`The RPC answers for chain ${chainId}, not HyperEVM.`)
  if (!(q.lost <= WORST)) throw new Error(`That would lose ${(q.lost * 100).toFixed(1)}% on the way. Nothing was sent.`)
  if (has <= amount) throw new Error(`HyperEVM holds ${formatEther(has)} HYPE, which is not more than the ${formatEther(amount)} to move.`)
  const { to, data } = q
  const gas = ((await hyperEvm.estimateGas({ account: address, to, data, value: amount })) * 13n) / 10n
  if (has < amount + gas * fees.maxFeePerGas) throw new Error(`HyperEVM holds ${formatEther(has)} HYPE, too little for ${formatEther(amount)} and the fee.`)
  const raw = await me.signTransaction({ type: 'eip1559', chainId: HYPEREVM, nonce, to, data, value: amount, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas })
  console.log(`Moving ${formatEther(amount)} HYPE, for at least ${formatEther(q.least)} ETH: ${keccak256(raw)}`)
  const hash = await hyperEvm.sendRawTransaction({ serializedTransaction: raw })
  const receipt = await hyperEvm.waitForTransactionReceipt({ hash, timeout: 90_000 })
  if (receipt.status !== 'success') throw new Error('HyperEVM refused the deposit. Only the fee is gone.')
  for (let i = 0; i < 40; i++) {
    const now = await robinhood.getBalance({ address })
    if (now >= before + q.least) return console.log(`Arrived. Robinhood Chain holds ${formatEther(now)} ETH.`)
    await wait(3000)
  }
  throw new Error('Relay took the deposit, but nothing has arrived after two minutes. Look again later with status.')
}
