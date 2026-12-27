import { BaseError, ContractFunctionRevertedError, decodeEventLog, encodeFunctionData, erc20Abi, formatEther, formatUnits, HttpRequestError, keccak256, parseEther, type Address, type Hex, type PrivateKeyAccount, type TransactionReceipt } from 'viem'
import { FACTORY_ABI, WALLET_ABI } from '../src/abi.ts'
import { ETH_USDG, FACTORY, ROBINHOOD, USDG, walletFor } from '../src/robinhood.ts'
import { decodeWalletLog, minOut, NATIVE, sellsZero, swapCall, withdrawCall } from '../src/wallet.ts'
import { client } from './factory.ts'

/*
 * One wallet's whole life on Robinhood Chain with real money, very little of it: create, deposit, swap
 * half to USDG and back, withdraw everything. In between it asks the chain for what must never work,
 * in calls that send nothing. Money is followed by balances, not by what the events say.
 *
 * If it stops halfway, running it again goes on with the wallet and the money that are there, and
 * --out does only the last step: everything back to the owner.
 */

const DEPOSIT = parseEther('0.0003')
/** the most all fees together may come to, or nothing more is sent */
const MOST_GAS = parseEther('0.0003')
const SLIPPAGE_BPS = 50
const MAX_COST = 0.02
const STRANGER = '0x00000000000000000000000000000000000a11ce'

const usdg = (x: bigint) => `${formatUnits(x, 6)} USDG`
const eth = (x: bigint) => `${formatEther(x)} ETH`

function must(what: string, ok: boolean) {
  if (!ok) throw new Error(`NOT TRUE: ${what}`)
  console.log(`ok   ${what}`)
}

async function refused(what: string, name: string, call: Promise<unknown>) {
  const e = await call.then(() => null, (x: unknown) => x)
  if (e === null) throw new Error(`NOT REFUSED: ${what}`)
  const why = e instanceof BaseError ? e.walk(x => x instanceof ContractFunctionRevertedError) : null
  // no answer from the node is not a refusal by the contract, and must not look like one
  if (!(why instanceof ContractFunctionRevertedError)) throw e
  must(`refused, ${name}: ${what}`, why.data?.errorName === name)
}

export async function tryout(me: PrivateKeyAccount, onlyOut = false) {
  const owner = me.address
  const factory = FACTORY
  if (!factory) throw new Error('There is no factory yet.')
  if ((await client.getChainId()) !== ROBINHOOD.id) throw new Error('The RPC answers for another chain.')
  const wallet = walletFor(owner)
  // the block of the last transaction: a node that lags behind must not answer with what was before it
  let seen: bigint | undefined
  const held = async (who: Address) => {
    const [ETH, dollars] = await Promise.all([client.getBalance({ address: who, blockNumber: seen }), client.readContract({ address: USDG, abi: erc20Abi, functionName: 'balanceOf', args: [who], blockNumber: seen })])
    return { ETH, USDG: dollars }
  }

  // the one call viem does not repeat by itself. Turned away for asking too often means it was never taken in.
  async function pass(raw: Hex) {
    for (let i = 1; ; i++) {
      try {
        return await client.sendRawTransaction({ serializedTransaction: raw })
      } catch (e) {
        const http = e instanceof BaseError ? e.walk(x => x instanceof HttpRequestError) : null
        if (i > 4 || !(http instanceof HttpRequestError) || http.status !== 429) throw e
        await new Promise(r => setTimeout(r, i * 2_000))
      }
    }
  }

  let paid = 0n
  const txs: Record<string, Hex> = {}
  async function send(what: string, tx: { to: Address; data?: Hex; value?: bigint }): Promise<TransactionReceipt> {
    const [gas, fees, nonce, has] = await Promise.all([client.estimateGas({ account: owner, ...tx }), client.estimateFeesPerGas(), client.getTransactionCount({ address: owner, blockTag: 'pending' }), client.getBalance({ address: owner })])
    const limit = (gas * 13n) / 10n
    const most = limit * fees.maxFeePerGas
    if (paid + most > MOST_GAS) throw new Error(`${what} could cost ${eth(most)} in fees, more than planned. It was not sent.`)
    if (has < most + (tx.value ?? 0n)) throw new Error(`${owner} has ${eth(has)}, too little for ${what}. It was not sent.`)
    const raw = await me.signTransaction({ type: 'eip1559', chainId: ROBINHOOD.id, nonce, ...tx, gas: limit, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas })
    // written down before it is sent: if the answer gets lost, this is how to find it
    console.log(`sent ${what}: ${keccak256(raw)}`)
    const hash = await pass(raw)
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 })
    paid += receipt.gasUsed * receipt.effectiveGasPrice
    if (receipt.status !== 'success') throw new Error(`${what} failed on the chain.`)
    txs[what] = hash
    seen = receipt.blockNumber
    for (let i = 0; (await client.getBlockNumber({ cacheTime: 0 })) < seen + 5n; i++) {
      if (i > 40) throw new Error('The node does not catch up. Run it again, it goes on from here.')
      await new Promise(r => setTimeout(r, 500))
    }
    return receipt
  }
  const events = (r: TransactionReceipt) => r.logs.filter(l => l.address.toLowerCase() === wallet.toLowerCase()).map(decodeWalletLog)

  // 1. create
  const start = await held(owner)
  console.log(`owner  ${owner}, ${eth(start.ETH)}\nwallet ${wallet}, worked out here before it exists`)
  const found = () => client.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'walletOf', args: [owner] })
  if (BigInt(await found()) === 0n) {
    const made = await send('create', { to: factory, data: encodeFunctionData({ abi: FACTORY_ABI, functionName: 'create', args: [owner] }) })
    must('the factory says it made this wallet for this owner', made.logs.some(l => {
      if (l.address.toLowerCase() !== factory.toLowerCase()) return false
      const e = decodeEventLog({ abi: FACTORY_ABI, topics: l.topics, data: l.data })
      return e.eventName === 'WalletCreated' && e.args.wallet === wallet && e.args.owner === owner
    }))
  }
  must('it stands at the address worked out before', (await found()) === wallet)
  const read = { address: wallet, abi: WALLET_ABI } as const
  must('its owner is the one it was made for, and it has no agent', (await client.readContract({ ...read, functionName: 'owner' })) === owner && BigInt(await client.readContract({ ...read, functionName: 'operator' })) === 0n)
  await refused('a second wallet for the same owner', 'AlreadyCreated', client.simulateContract({ account: STRANGER, address: factory, abi: FACTORY_ABI, functionName: 'create', args: [owner] }))

  // 2. deposit
  let inside = await held(wallet)
  if (!onlyOut && inside.ETH < DEPOSIT / 2n && inside.USDG === 0n) {
    const before = inside.ETH
    const e = events(await send('deposit', { to: wallet, value: DEPOSIT }))
    inside = await held(wallet)
    must(`${eth(DEPOSIT)} arrived, and the wallet wrote it down`, inside.ETH === before + DEPOSIT && e.some(x => x?.name === 'NativeReceived' && x.amount === DEPOSIT))
  }

  // 3. what nobody else may do, now that there is money in it. Only asked, never sent.
  const late = BigInt(Math.floor(Date.now() / 1000) + 600)
  const some = inside.ETH / 2n
  const as = (account: Address) => ({ account, ...read }) as const
  await refused('a stranger withdraws', 'NotOwner', client.simulateContract({ ...as(STRANGER), functionName: 'withdraw', args: [NATIVE, STRANGER, 1n] }))
  await refused('a stranger makes themselves the agent', 'NotOwner', client.simulateContract({ ...as(STRANGER), functionName: 'setOperator', args: [STRANGER] }))
  await refused('a stranger swaps', 'NotOperator', client.simulateContract({ ...as(STRANGER), functionName: 'swap', args: [ETH_USDG[2], true, 1n, 1n, late] }))
  await refused('the factory withdraws', 'NotOwner', client.simulateContract({ ...as(factory), functionName: 'withdraw', args: [NATIVE, factory, 1n] }))
  await refused('a relay with a made-up signature', 'BadSignature', client.simulateContract({ ...as(STRANGER), functionName: 'relay', args: [withdrawCall(NATIVE, STRANGER, 1n), late, `0x${'11'.repeat(64)}1b`] }))
  if (some > 0n) {
    await refused('a swap after its deadline', 'Expired', client.simulateContract({ ...as(owner), functionName: 'swap', args: [ETH_USDG[2], true, some, 1n, 1n] }))
    await refused('a swap that would give less than its minimum', 'InsufficientOutput', client.simulateContract({ ...as(owner), functionName: 'swap', args: [ETH_USDG[2], true, some, 2n ** 100n, late] }))
  }

  // 4. there and back, each through the pool that pays most, the way the app does it
  const mids = (await (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"allMids"}', signal: AbortSignal.timeout(15_000) })).json()) as Record<string, string>
  const price = Number(mids.ETH)
  if (!(price > 0)) throw new Error('There is no ETH price to check the pools against.')
  async function swap(what: string, sell: Address, amount: bigint) {
    const before = await held(wallet)
    const answers = await Promise.allSettled(ETH_USDG.map(async pool => ({ pool, gets: (await client.simulateContract({ ...as(owner), functionName: 'swap', args: [pool, sellsZero(pool, sell), amount, 1n, late] })).result })))
    const good = answers.flatMap(a => (a.status === 'fulfilled' ? [a.value] : [])).sort((a, b) => (b.gets > a.gets ? 1 : -1))
    if (!good.length) throw new Error('No pool takes this swap.')
    const { pool, gets } = good[0]
    const fromEth = sell === NATIVE
    const worth = (x: bigint, isEth: boolean) => (isEth ? Number(formatEther(x)) * price : Number(formatUnits(x, 6)))
    const cost = 1 - worth(gets, !fromEth) / worth(amount, fromEth)
    if (!(cost <= MAX_COST)) throw new Error(`The best pool costs ${(cost * 100).toFixed(2)}% against Hyperliquid. Nothing was sent.`)
    const least = minOut(gets, SLIPPAGE_BPS)
    const deadline = (await client.getBlock()).timestamp + 600n
    const e = events(await send(what, { to: wallet, data: swapCall(pool, sell, amount, least, deadline) })).find(x => x?.name === 'Swapped')
    const after = await held(wallet)
    const [gone, came] = fromEth ? [before.ETH - after.ETH, after.USDG - before.USDG] : [before.USDG - after.USDG, after.ETH - before.ETH]
    console.log(`     ${good.length} of ${ETH_USDG.length} pools answered. ${fromEth ? `${eth(gone)} -> ${usdg(came)}` : `${usdg(gone)} -> ${eth(came)}`}, ${(cost * 100).toFixed(2)}% against Hyperliquid`)
    must('exactly the amount left, at least the minimum came in, and the event says the same', gone === amount && came >= least && e?.name === 'Swapped' && e.amountIn === gone && e.amountOut === came)
  }
  if (!onlyOut) {
    if (some > 0n && inside.USDG === 0n) await swap('swap ETH to USDG', NATIVE, some)
    inside = await held(wallet)
    if (inside.USDG > 0n) await swap('swap USDG to ETH', USDG, inside.USDG)
  }

  // 5. everything out
  inside = await held(wallet)
  await refused('more than there is', 'TransferFailed', client.simulateContract({ ...as(owner), functionName: 'withdraw', args: [NATIVE, owner, inside.ETH + 1n] }))
  const had = (await held(owner)).ETH
  const paidBefore = paid
  if (inside.USDG > 0n) await send('withdraw USDG', { to: wallet, data: withdrawCall(USDG, owner, inside.USDG) })
  if (inside.ETH > 0n) await send('withdraw', { to: wallet, data: withdrawCall(NATIVE, owner, inside.ETH) })
  const [empty, end] = await Promise.all([held(wallet), held(owner)])
  must('the wallet is empty', empty.ETH === 0n && empty.USDG === 0n)
  // the chain takes its fee from the same account, so what came back is what is left plus the fee
  must(`${eth(inside.ETH)} came back to the owner`, end.ETH + (paid - paidBefore) === had + inside.ETH)
  console.log(`fees ${eth(paid)}${onlyOut ? '' : `, all in all the owner is ${eth(start.ETH - end.ETH)} lower`}`)
  console.log(JSON.stringify({ wallet, ...txs }, null, 2))
}
