import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, toHex, type Hex } from 'viem'
import { NATIVE, WALLET_ABI, WALLET_TOPICS } from '@kastrel/chain'
import { recheck, scanOnce, TRANSFER_TOPIC, type IndexerConfig, type IndexerDeps } from '../src/indexer.ts'
import { kastrWatcher, poolQuoteUsd, STATE_VIEW } from '../src/kastr.ts'
import { hex, type Rpc } from '../src/rpc.ts'
import { heldDepositUsd, memoryStore } from '../src/store.ts'

const KASTR = '0x00000000000000000000000000000000000000a1'
const OTHER = '0x00000000000000000000000000000000000000b2'
const WALLET = '0x00000000000000000000000000000000000000c3'
const STRANGER = '0x00000000000000000000000000000000000000d4'
const POOL_MANAGER = '0x00000000000000000000000000000000000000e5'
const AGENT = '0x00000000000000000000000000000000000000f6'
const WALLET2 = '0x00000000000000000000000000000000000000c4'
const E18 = 10n ** 18n
const topic = (addr: string) => `0x${addr.slice(2).padStart(64, '0')}`

interface RawLog { address: string; topics: string[]; data: string; blockNumber: string; blockHash: string; transactionHash: string; logIndex: string }
type WalletEventName = 'NativeReceived' | 'Withdrawn' | 'Swapped'

function chain() {
  const logs: RawLog[] = []
  const state = { head: 100, safe: 0, maxLogs: Infinity, maxSpan: Infinity, lagging: false }
  const getLogsCalls: [number, number][] = []
  const rpc: Rpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === 'eth_blockNumber') return hex(state.head) as T
      if (method === 'eth_getBlockByNumber') {
        if (params[0] === 'safe') return { number: hex(state.safe) } as T
        if (state.lagging) return null as T
        const l = logs.find(x => x.blockNumber === params[0])
        return { hash: l?.blockHash ?? `0xempty${params[0]}` } as T
      }
      if (method === 'eth_getLogs') {
        const f = params[0] as { fromBlock: string; toBlock: string; address?: string[]; topics: (string | string[] | null)[] }
        const [from, to] = [parseInt(f.fromBlock, 16), parseInt(f.toBlock, 16)]
        getLogsCalls.push([from, to])
        const fits = (l: RawLog) => f.topics.every((t, i) => t === null || ([] as string[]).concat(t).includes(l.topics[i]))
        const hits = logs.filter(l => {
          const b = parseInt(l.blockNumber, 16)
          return b >= from && b <= to && fits(l) && (!f.address || f.address.includes(l.address))
        })
        // both in the words of Robinhood Chain's public RPC
        if (to - from + 1 > state.maxSpan) throw new Error(`rpc eth_getLogs: query spans ${to - from + 1} blocks (${from} to ${to}), but only ${state.maxSpan} are allowed for this request; narrow the block range`)
        if (hits.length > state.maxLogs) throw new Error('rpc eth_getLogs: logs matched by query exceeds limit of 10000')
        return hits as T
      }
      throw new Error(`unexpected ${method}`)
    },
  }
  const at = (block: number, tx: string, index: number, hash = `0xh${block}`) =>
    ({ blockNumber: hex(block), blockHash: hash, transactionHash: tx, logIndex: hex(index) })
  return {
    rpc, logs, state, getLogsCalls,
    transfer(token: string, from: string, to: string, amount: bigint, block: number, tx: string, index: number, hash?: string) {
      logs.push({ address: token, topics: [TRANSFER_TOPIC, topic(from), topic(to)], data: toHex(amount, { size: 32 }), ...at(block, tx, index, hash) })
    },
    /** an event emitted by the wallet contract at `wallet` itself */
    emit(wallet: string, eventName: WalletEventName, args: Record<string, string>, values: bigint[], block: number, tx: string, index: number, hash?: string) {
      const topics = encodeEventTopics({ abi: WALLET_ABI, eventName, args } as never) as string[]
      const data = encodeAbiParameters(values.map(() => ({ type: 'uint256' })), values)
      logs.push({ address: wallet, topics, data, ...at(block, tx, index, hash) })
    },
  }
}

function indexer() {
  const c = chain()
  const mem = memoryStore()
  mem.addWallet(WALLET, 'acct1')
  const deps: IndexerDeps = { rpc: c.rpc, store: mem.store, priceUsd: async s => (s === 'ETH' ? 40 : 0.5) }
  const cfg: IndexerConfig = {
    chainId: 4663, tokens: [{ address: KASTR, symbol: 'KASTR', decimals: 18 }], native: { symbol: 'ETH', decimals: 18 }, finality: 12, maxRange: 50, since: 1000,
  }
  /** the on-chain ledger as [account, asset, kind, whole tokens, usd, ref] */
  const ledger = () => mem.ledger.map(l => [l.account, l.asset, l.kind, Number(l.amount) / 1e18, l.usd, l.ref])
  return { ...c, mem, deps, cfg, ledger }
}

test("with finality 'safe' only blocks at or below the node's safe block are read", async () => {
  const x = indexer()
  x.cfg.finality = 'safe'
  x.state.head = 5000
  x.state.safe = 40
  await x.mem.store.setCursor('deposits', 30)
  x.transfer(KASTR, STRANGER, WALLET, E18, 45, '0x0a', 0)
  assert.deepEqual(await scanOnce(x.cfg, x.deps), { from: 30, to: 40, posted: 0 })
  x.state.safe = 45
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.mem.ledger.length, 1)
})

test('a range with too many logs is split until the node accepts it', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 0)
  for (let b = 0; b < 8; b++) x.transfer(KASTR, STRANGER, WALLET, E18, b, `0x1${b}`, 0, `0xb${b}`)
  x.state.maxLogs = 3
  x.cfg.maxRange = 8
  const r = await scanOnce(x.cfg, x.deps)
  assert.equal(r!.posted, 8)
  // the wallet-event query first (no hits), then the transfer query split in halves
  assert.deepEqual(x.getLogsCalls.slice(0, 4), [[0, 7], [0, 7], [0, 3], [0, 1]])
})

test('a range with more blocks than the node allows is split too', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 0)
  for (let b = 0; b < 8; b++) x.transfer(KASTR, STRANGER, WALLET, E18, b, `0x1${b}`, 0, `0xb${b}`)
  x.state.maxSpan = 4
  x.cfg.maxRange = 8
  assert.equal((await scanOnce(x.cfg, x.deps))!.posted, 8)
})

test('native ETH is a deposit from the wallet event, and only from known wallets', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.emit(WALLET, 'NativeReceived', { from: STRANGER }, [3n * E18], 20, '0x20', 1)
  x.emit(STRANGER, 'NativeReceived', { from: STRANGER }, [9n * E18], 21, '0x21', 0)
  x.transfer(KASTR, STRANGER, WALLET, 2n * E18, 20, '0x22', 0)
  await scanOnce(x.cfg, x.deps)
  // posted in block and log order, the KASTR transfer (log 0) before the ETH (log 1)
  assert.deepEqual(x.ledger(), [
    ['acct1', 'KASTR', 'deposit', 2, 1, '4663:0x22:0'],
    ['acct1', 'ETH', 'deposit', 3, 120, '4663:0x20:1'],
  ])
  assert.equal(x.mem.entries.get('4663:0x20:1')!.counterparty, STRANGER)
})

test('a deposit is posted once, in token units with its USD value, only after enough confirmations', async () => {
  const x = indexer()
  x.state.head = 50
  await x.mem.store.setCursor('deposits', 30)
  x.transfer(KASTR, STRANGER, WALLET, 200n * E18, 45, '0x01', 0)
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.mem.ledger.length, 0, 'block 45 is only 5 deep')
  x.state.head = 60
  await scanOnce(x.cfg, x.deps)
  await x.mem.store.setCursor('deposits', 30)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.ledger(), [['acct1', 'KASTR', 'deposit', 200, 100, '4663:0x01:0']])
})

test('transfers to strangers, from unknown tokens, and from a wallet to itself are ignored', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.transfer(KASTR, STRANGER, STRANGER, E18, 20, '0x02', 0)
  x.transfer(OTHER, STRANGER, WALLET, E18, 21, '0x03', 0)
  x.transfer(KASTR, WALLET, WALLET, E18, 22, '0x04', 0)
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.mem.ledger.length, 0)
})

test("a swap posts its two legs, and the pool manager's payout in the same transaction is not a deposit", async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  // the agent sells 3 ETH for 100 KASTR: the pool manager pays the KASTR out, then the wallet reports
  x.transfer(KASTR, POOL_MANAGER, WALLET, 100n * E18, 20, '0x30', 1)
  x.emit(WALLET, 'Swapped', { by: AGENT, currencyIn: NATIVE, currencyOut: KASTR }, [3n * E18, 100n * E18], 20, '0x30', 2)
  // a real KASTR deposit a block later
  x.transfer(KASTR, STRANGER, WALLET, 10n * E18, 21, '0x31', 0)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.ledger(), [
    ['acct1', 'KASTR', 'swap', 100, 50, '4663:0x30:2:bought'],
    ['acct1', 'ETH', 'swap', -3, -120, '4663:0x30:2:sold'],
    ['acct1', 'KASTR', 'deposit', 10, 5, '4663:0x31:0'],
  ])
  assert.equal(x.mem.entries.get('4663:0x30:2:sold')!.counterparty, AGENT, 'who swapped is kept, so agent trades can be told apart')
  assert.equal(heldDepositUsd([...x.mem.entries.values()]), 5, 'a swap does not change what counts as deposited')
})

test("the owner's withdrawals post as negative entries and lower the held deposit, never below zero", async () => {
  const x = indexer()
  x.mem.addWallet(WALLET2, 'acct2')
  await x.mem.store.setCursor('deposits', 10)
  x.emit(WALLET, 'NativeReceived', { from: STRANGER }, [5n * E18], 20, '0x40', 0)
  x.emit(WALLET, 'Withdrawn', { currency: NATIVE, to: STRANGER }, [2n * E18], 21, '0x41', 0)
  // ETH sent from one Kastrel wallet to another: a withdrawal for one, a deposit for the other
  x.emit(WALLET, 'Withdrawn', { currency: NATIVE, to: WALLET2 }, [E18], 22, '0x42', 0)
  x.emit(WALLET2, 'NativeReceived', { from: WALLET }, [E18], 22, '0x42', 1)
  // a token we do not list was never valued in, so it is not valued out either
  x.emit(WALLET, 'Withdrawn', { currency: OTHER, to: STRANGER }, [E18], 23, '0x43', 0)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.ledger(), [
    ['acct1', 'ETH', 'deposit', 5, 200, '4663:0x40:0'],
    ['acct1', 'ETH', 'withdrawal', -2, -80, '4663:0x41:0'],
    ['acct1', 'ETH', 'withdrawal', -1, -40, '4663:0x42:0'],
    ['acct2', 'ETH', 'deposit', 1, 40, '4663:0x42:1'],
  ])
  const of = (account: string) => [...x.mem.entries.values()].filter(e => e.account === account)
  assert.equal(heldDepositUsd(of('acct1')), 80)
  assert.equal(heldDepositUsd([...of('acct1'), { ...of('acct1')[1], key: 'more', usd: -500 }]), 0)
})

test('one scan never asks the node for more than maxRange blocks', async () => {
  const x = indexer()
  x.state.head = 1000
  await x.mem.store.setCursor('deposits', 100)
  await scanOnce(x.cfg, x.deps)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.getLogsCalls, [[100, 149], [100, 149], [150, 199], [150, 199]])
})

test('a post that fails is retried into exactly one entry', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.transfer(KASTR, STRANGER, WALLET, E18, 20, '0x04', 0)
  x.mem.failPosts(1)
  await assert.rejects(scanOnce(x.cfg, x.deps), /database unavailable/)
  assert.equal(await x.mem.store.cursor('deposits'), 10, 'the cursor stays put so the block is read again')
  await scanOnce(x.cfg, x.deps)
  await x.mem.store.setCursor('deposits', 10)
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.mem.ledger.length, 1)
})

test('one block stuffed with look-alike events does not stop the deposits of others', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.state.maxLogs = 100
  for (let i = 0; i < 101; i++) x.logs.push({ address: STRANGER, topics: [WALLET_TOPICS.NativeReceived], data: '0x', blockNumber: hex(20), blockHash: '0xh20', transactionHash: '0xspam', logIndex: hex(i) })
  for (let i = 0; i < 101; i++) x.transfer(KASTR, STRANGER, STRANGER, 1n, 21, '0xspam2', i)
  x.emit(WALLET, 'NativeReceived', { from: STRANGER }, [E18], 20, '0x50', 200)
  x.transfer(KASTR, STRANGER, WALLET, E18, 21, '0x51', 200)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.ledger().map(l => [l[1], l[3]]), [['ETH', 1], ['KASTR', 1]])
})

test('what happened in a wallet before the app knew it is read once it does', async () => {
  const x = indexer()
  x.cfg.since = 5
  await x.mem.store.setCursor('deposits', 10)
  x.emit(WALLET2, 'NativeReceived', { from: STRANGER }, [2n * E18], 6, '0x60', 0)
  x.transfer(KASTR, STRANGER, WALLET2, E18, 20, '0x61', 0)
  await scanOnce(x.cfg, x.deps)
  assert.equal(x.mem.ledger.length, 0)
  x.mem.addWallet(WALLET2, 'acct2')
  assert.equal((await scanOnce(x.cfg, { ...x.deps }))?.posted, 2)
  await scanOnce(x.cfg, x.deps)
  assert.deepEqual(x.ledger().map(l => [l[0], l[1], l[3]]), [['acct2', 'ETH', 2], ['acct2', 'KASTR', 1]])
})

test('selling to a pool of your own for junk, again and again, leaves nothing that counts as held', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  for (let i = 0; i < 4; i++) {
    x.emit(WALLET, 'NativeReceived', { from: STRANGER }, [5n * E18], 20 + 2 * i, `0xa${i}`, 0)
    x.emit(WALLET, 'Swapped', { by: STRANGER, currencyIn: NATIVE, currencyOut: OTHER }, [5n * E18, 1n], 21 + 2 * i, `0xb${i}`, 0)
  }
  await scanOnce(x.cfg, x.deps)
  assert.equal(heldDepositUsd([...x.mem.entries.values()]), 0)
})

const row = (kind: 'deposit' | 'withdrawal' | 'swap', token: string, amount: number, usd: number, block: number, leg = '') =>
  ({ key: `1:0x${block}:0${leg}`, account: 'a', kind, token, amount: BigInt(amount), usd, counterparty: STRANGER, block, logIndex: 0, blockHash: '0x' })

test('an empty wallet holds nothing, whatever the price did since the deposit', () => {
  assert.equal(heldDepositUsd([row('deposit', 'ETH', 5, 200, 1), row('withdrawal', 'ETH', -5, -100, 2)]), 0)
  // half of it stays, and so does half of what was paid
  assert.equal(heldDepositUsd([row('deposit', 'ETH', 4, 200, 1), row('withdrawal', 'ETH', -2, -900, 2)]), 100)
})

test('what an honest swap costs is excused up to a point, and a bad one is not', () => {
  const swap = (block: number, sold: [string, number, number], bought: [string, number, number]) =>
    [row('swap', bought[0], bought[1], bought[2], block, ':bought'), row('swap', sold[0], -sold[1], -sold[2], block, ':sold')]
  const start = row('deposit', 'ETH', 100, 100, 1)
  assert.equal(heldDepositUsd([start, ...swap(2, ['ETH', 100, 100], ['USDG', 99, 99])]), 100)
  // back and forth at 3% a time: 5 dollars are excused in all, the rest comes off
  assert.equal(heldDepositUsd([start, ...swap(2, ['ETH', 100, 100], ['USDG', 97, 97]), ...swap(3, ['USDG', 97, 97], ['ETH', 94, 94])]), 96)
  assert.equal(heldDepositUsd([start, ...swap(2, ['ETH', 100, 100], ['USDG', 1, 1])]), 6)
  // a gift from the pool is not a deposit
  assert.equal(heldDepositUsd([start, ...swap(2, ['ETH', 100, 100], ['USDG', 900, 900])]), 100)
})

test('a node with no answer takes nothing away, and a replaced entry is read again', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.emit(WALLET, 'NativeReceived', { from: STRANGER }, [5n * E18], 20, '0x70', 0)
  x.emit(WALLET, 'Withdrawn', { currency: NATIVE, to: STRANGER }, [5n * E18], 30, '0x71', 0)
  await scanOnce(x.cfg, x.deps)
  x.state.lagging = true
  assert.equal(await recheck(x.deps, 90), 0)
  x.state.lagging = false
  // the withdrawal is now in an earlier block, and block 30 is another one
  Object.assign(x.logs[1], { blockNumber: hex(28), blockHash: '0xh28b' })
  assert.equal(await recheck(x.deps, 90), 1)
  assert.equal(await x.mem.store.cursor('deposits'), 10)
  await scanOnce(x.cfg, x.deps)
  assert.equal(await recheck(x.deps, 90), 0)
  assert.deepEqual(x.ledger().map(l => [l[2], l[3], l[5]]), [
    ['deposit', 5, '4663:0x70:0'], ['withdrawal', -5, '4663:0x71:0'], ['withdrawal', 5, '4663:0x71:0:reorg'], ['withdrawal', -5, '4663:0x71:0#2'],
  ])
  assert.equal(heldDepositUsd([...x.mem.entries.values()]), 0)
})

test('an entry whose block was replaced is reversed once', async () => {
  const x = indexer()
  await x.mem.store.setCursor('deposits', 10)
  x.transfer(KASTR, STRANGER, WALLET, 4n * E18, 20, '0x05', 0)
  await scanOnce(x.cfg, x.deps)
  assert.equal(await recheck(x.deps, 600), 0)
  x.logs[0].blockHash = '0xother'
  assert.equal(await recheck(x.deps, 600), 1)
  assert.equal(await recheck(x.deps, 600), 0)
  assert.deepEqual(x.ledger().map(l => [l[3], l[4], l[5]]), [[4, 2, '4663:0x05:0'], [-4, -2, '4663:0x05:0:reorg']])
})

const sqrtX96 = (price: number) => BigInt(Math.round(Math.sqrt(price) * 2 ** 96))

test('pool price and depth come out in USD, inverted when KASTR is token1', () => {
  const same = { decimals0: 18, decimals1: 18, invert: false }
  const a = poolQuoteUsd(sqrtX96(1), 10n ** 18n, same, 30)
  assert.ok(Math.abs(a.price - 30) < 1e-9)
  assert.ok(Math.abs(a.liquidity - Math.sqrt(30)) < 1e-9)
  const b = poolQuoteUsd(sqrtX96(4), 10n ** 18n, { ...same, invert: true }, 30)
  assert.ok(Math.abs(b.price - 7.5) < 1e-9)
})

test('the KASTR watcher reads StateView, marks at the TWAP and halts on a sudden move', async () => {
  let price = 0.02
  const rpc: Rpc = {
    async call<T>(_m: string, params: unknown[]): Promise<T> {
      const { functionName } = decodeFunctionData({ abi: STATE_VIEW, data: (params[0] as { data: Hex }).data })
      if (functionName === 'getSlot0') return encodeFunctionResult({ abi: STATE_VIEW, functionName, result: [sqrtX96(price), 0, 0, 3000] }) as T
      return encodeFunctionResult({ abi: STATE_VIEW, functionName: 'getLiquidity', result: 10n ** 24n }) as T
    },
  }
  const cfg = { stateView: KASTR as Hex, poolId: `0x${'11'.repeat(32)}` as Hex, decimals0: 18, decimals1: 18, invert: false, twapMs: 300_000, maxDeviation: 0.05 }
  let usd: number | undefined
  const read = kastrWatcher(rpc, cfg, () => usd)
  assert.equal(await read(0), null, 'no ETH price yet means no quote at all')
  usd = 1
  const first = (await read(1000))!
  assert.ok(Math.abs(first.spot - 0.02) < 1e-12 && !first.halted)
  assert.ok(first.book!.asks.length > 0)
  price = 0.024
  const jumped = (await read(61_000))!
  assert.ok(Math.abs(jumped.spot - 0.024) < 1e-12)
  assert.ok(Math.abs(jumped.mark - 0.02) < 1e-9, 'the mark lags at the TWAP')
  assert.equal(jumped.halted, true)
})
