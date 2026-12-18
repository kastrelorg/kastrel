import { keccak256, toBytes } from 'viem'
import { hex, type Rpc } from './rpc.ts'
import type { DepositRow, Store } from './store.ts'

/*
 * Credits deposits into user wallets on Elysium. Only final blocks are read, each deposit is keyed
 * by chain, tx and log index so it can never credit twice, and recently credited deposits are
 * re-checked so a replaced block reverses its credit.
 *
 * Elysium is an Arbitrum Nitro rollup with ~0.14 s blocks, so a confirmation count means little.
 * Its `safe` tag is the last block posted to HyperEVM (about 8 minutes behind the head), and that
 * is the line we credit at.
 *
 * ERC20 deposits are Transfer logs into a wallet. Native HYPE emits no Transfer log, so the Kestrel
 * wallet contract emits NativeReceived from its receive() and that log is credited instead.
 */

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
export const NATIVE_RECEIVED_TOPIC = keccak256(toBytes('NativeReceived(address,uint256)'))

export interface Token {
  address: string
  symbol: string
  decimals: number
}

export interface IndexerConfig {
  chainId: number
  tokens: Token[]
  /** the gas token, credited from wallets' NativeReceived logs; leave out to skip native deposits */
  native?: { symbol: string; decimals: number }
  /** 'safe' reads up to the node's safe block; a number reads that many blocks behind the head */
  finality: 'safe' | number
  /** most blocks one eth_getLogs may span; halved on the fly when the node's log count cap bites */
  maxRange: number
}

export interface IndexerDeps {
  rpc: Rpc
  store: Store
  priceUsd(symbol: string): Promise<number>
  /** posts to the ledger; a negative amount reverses */
  credit(account: string, usd: number, ref: string): Promise<void>
}

interface Log {
  address: string
  topics: string[]
  data: string
  blockNumber: string
  blockHash: string
  transactionHash: string
  logIndex: string
}

const CURSOR = 'deposits'

/** The newest block we treat as final. */
export async function finalHead(rpc: Rpc, finality: IndexerConfig['finality']): Promise<number> {
  if (finality === 'safe') {
    const b = await rpc.call<{ number: string } | null>('eth_getBlockByNumber', ['safe', false])
    if (!b) throw new Error('node returned no safe block')
    return parseInt(b.number, 16)
  }
  return parseInt(await rpc.call<string>('eth_blockNumber', []), 16) - finality
}

// Elysium's public RPC caps a query at 10,000 logs, whatever the block span
const TOO_MANY = /limit exceeded|too many|more than \d+ results|response size/i

/** eth_getLogs over [from, to], split in halves while the node refuses for size. A single block that is still too big throws. */
export async function getLogsSplit<T>(rpc: Rpc, filter: Record<string, unknown>, from: number, to: number): Promise<T[]> {
  try {
    return await rpc.call<T[]>('eth_getLogs', [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }])
  } catch (err) {
    if (!TOO_MANY.test(String((err as Error).message)) || from === to) throw err
    const mid = Math.floor((from + to) / 2)
    return [...(await getLogsSplit<T>(rpc, filter, from, mid)), ...(await getLogsSplit<T>(rpc, filter, mid + 1, to))]
  }
}

interface Found {
  log: Log
  account: string
  symbol: string
  decimals: number
  amount: bigint
}

export async function scanOnce(cfg: IndexerConfig, d: IndexerDeps): Promise<{ from: number; to: number; credited: number } | null> {
  const safe = await finalHead(d.rpc, cfg.finality)
  const from = (await d.store.cursor(CURSOR)) ?? safe
  if (from > safe) return null
  const to = Math.min(safe, from + cfg.maxRange - 1)

  const wallets = await d.store.vaults()
  const found: Found[] = []
  if (cfg.tokens.length) {
    const logs = await getLogsSplit<Log>(d.rpc, { address: cfg.tokens.map(t => t.address), topics: [TRANSFER_TOPIC] }, from, to)
    for (const log of logs) {
      const account = wallets.get(`0x${log.topics[2]?.slice(26)}`.toLowerCase())
      const token = cfg.tokens.find(t => t.address.toLowerCase() === log.address.toLowerCase())
      if (account && token) found.push({ log, account, symbol: token.symbol, decimals: token.decimals, amount: BigInt(log.data) })
    }
  }
  if (cfg.native) {
    // no address filter: there are too many wallets to list, so the emitter is matched here instead
    const logs = await getLogsSplit<Log>(d.rpc, { topics: [NATIVE_RECEIVED_TOPIC] }, from, to)
    for (const log of logs) {
      const account = wallets.get(log.address.toLowerCase())
      if (account) found.push({ log, account, symbol: cfg.native.symbol, decimals: cfg.native.decimals, amount: BigInt(log.data) })
    }
  }
  found.sort((a, b) => parseInt(a.log.blockNumber, 16) - parseInt(b.log.blockNumber, 16) || parseInt(a.log.logIndex, 16) - parseInt(b.log.logIndex, 16))

  let credited = 0
  for (const f of found) {
    // priced before anything is written: no price means the whole scan retries, nothing half-done
    const usd = (Number(f.amount) / 10 ** f.decimals) * (await d.priceUsd(f.symbol))
    const row: DepositRow = {
      key: `${cfg.chainId}:${f.log.transactionHash}:${parseInt(f.log.logIndex, 16)}`,
      account: f.account, token: f.symbol, amount: f.amount, usd, block: parseInt(f.log.blockNumber, 16), blockHash: f.log.blockHash,
    }
    if (await d.store.hasDeposit(row.key)) continue
    // credit before recording: a crash in between retries into a no-op credit, never into a lost deposit
    await d.credit(f.account, usd, row.key)
    await d.store.recordDeposit(row)
    credited++
  }
  await d.store.setCursor(CURSOR, to + 1)
  return { from, to, credited }
}

/** Re-checks deposits from the last `window` blocks. A receipt that vanished or moved means the block was replaced. */
export async function recheck(d: IndexerDeps, window: number): Promise<number> {
  const head = parseInt(await d.rpc.call<string>('eth_blockNumber', []), 16)
  let reversed = 0
  for (const row of await d.store.recentDeposits(head - window)) {
    const tx = row.key.split(':')[1]
    const receipt = await d.rpc.call<{ blockHash: string } | null>('eth_getTransactionReceipt', [tx])
    if (receipt && receipt.blockHash === row.blockHash) continue
    await d.credit(row.account, -row.usd, `${row.key}:reorg`)
    await d.store.markReorged(row.key)
    reversed++
  }
  return reversed
}
