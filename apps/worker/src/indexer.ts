import { decodeWalletLog, NATIVE, WALLET_TOPICS } from '@kastrel/chain'
import { hex, type Rpc } from './rpc.ts'
import type { ChainRow, Store } from './store.ts'

/*
 * Reads what happens in users' Kastrel wallets on Elysium and posts it to the ledger as on-chain
 * assets: deposits in, the owner's withdrawals out, swaps inside the wallet. None of it touches the
 * paper balance, which is the season's equal start.
 *
 * Only final blocks are read, each entry is keyed by chain, tx and log index so it is posted once,
 * and recent entries are re-checked so a replaced block reverses them.
 *
 * Elysium is an Arbitrum Nitro rollup with ~0.14 s blocks, so a confirmation count means little.
 * Its `safe` tag is the last block posted to HyperEVM (about 8 minutes behind the head), and that
 * is the line we post at.
 *
 * Sources:
 * - ERC20 deposits: Transfer logs into a wallet, except the ones that are a leg of that wallet's own
 *   swap in the same transaction (the pool manager paying out), which the Swapped event covers.
 * - Native HYPE deposits: the wallet's NativeReceived, since a plain send emits no log.
 * - Withdrawals: the wallet's Withdrawn. Only the owner can cause one.
 * - Swaps: the wallet's Swapped, posted as two legs.
 */

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

export interface Token {
  address: string
  symbol: string
  decimals: number
}

export interface IndexerConfig {
  chainId: number
  tokens: Token[]
  /** the gas token; leave out to ignore native HYPE */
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

type Draft = { row: Omit<ChainRow, 'usd'>; symbol: string; decimals: number; logIndex: number }

const addr = (topic: string | undefined) => `0x${(topic ?? '').slice(26)}`.toLowerCase()

export async function scanOnce(cfg: IndexerConfig, d: IndexerDeps): Promise<{ from: number; to: number; posted: number } | null> {
  const safe = await finalHead(d.rpc, cfg.finality)
  const from = (await d.store.cursor(CURSOR)) ?? safe
  if (from > safe) return null
  const to = Math.min(safe, from + cfg.maxRange - 1)

  const wallets = await d.store.wallets()
  const assets = new Map<string, { symbol: string; decimals: number }>(cfg.tokens.map(t => [t.address.toLowerCase(), t]))
  if (cfg.native) assets.set(NATIVE, cfg.native)

  const drafts: Draft[] = []
  const draft = (log: Log, suffix: string, account: string, kind: ChainRow['kind'], currency: string, amount: bigint, counterparty: string) => {
    const asset = assets.get(currency.toLowerCase())
    // a token we do not list was never valued in, so its moves are not ours to post either
    if (!asset || amount === 0n) return
    const logIndex = parseInt(log.logIndex, 16)
    drafts.push({
      row: {
        key: `${cfg.chainId}:${log.transactionHash}:${logIndex}${suffix}`,
        account, kind, token: asset.symbol, amount, counterparty,
        block: parseInt(log.blockNumber, 16), blockHash: log.blockHash,
      },
      symbol: asset.symbol, decimals: asset.decimals, logIndex,
    })
  }

  // no address filter: there are too many wallets to list, so the emitter is matched here instead
  const walletLogs = await getLogsSplit<Log>(d.rpc, { topics: [Object.values(WALLET_TOPICS)] }, from, to)
  const swapTxs = new Set<string>()
  for (const log of walletLogs) {
    const account = wallets.get(log.address.toLowerCase())
    const e = account ? decodeWalletLog(log) : null
    if (!account || !e) continue
    if (e.name === 'NativeReceived') draft(log, '', account, 'deposit', NATIVE, e.amount, e.from)
    if (e.name === 'Withdrawn') draft(log, '', account, 'withdrawal', e.currency, -e.amount, e.to)
    if (e.name === 'Swapped') {
      swapTxs.add(`${log.transactionHash}:${log.address.toLowerCase()}`)
      draft(log, ':sold', account, 'swap', e.currencyIn, -e.amountIn, e.by)
      draft(log, ':bought', account, 'swap', e.currencyOut, e.amountOut, e.by)
    }
  }

  if (cfg.tokens.length) {
    const logs = await getLogsSplit<Log>(d.rpc, { address: cfg.tokens.map(t => t.address), topics: [TRANSFER_TOPIC] }, from, to)
    for (const log of logs) {
      const dest = addr(log.topics[2])
      const account = wallets.get(dest)
      if (!account || addr(log.topics[1]) === dest || swapTxs.has(`${log.transactionHash}:${dest}`)) continue
      draft(log, '', account, 'deposit', log.address, BigInt(log.data), addr(log.topics[1]))
    }
  }
  drafts.sort((a, b) => a.row.block - b.row.block || a.logIndex - b.logIndex || a.row.key.localeCompare(b.row.key))

  // all priced before anything is written: a missing price retries the whole range, nothing half-done
  const rows: ChainRow[] = []
  for (const x of drafts) rows.push({ ...x.row, usd: (Number(x.row.amount) / 10 ** x.decimals) * (await d.priceUsd(x.symbol)) })
  let posted = 0
  // each post writes the entry and its ledger row together; a key already posted is a no-op
  for (const row of rows) if (await d.store.post(row)) posted++
  await d.store.setCursor(CURSOR, to + 1)
  return { from, to, posted }
}

/** Re-checks entries from the last `window` blocks. A receipt that vanished or moved means the block was replaced. */
export async function recheck(d: IndexerDeps, window: number): Promise<number> {
  const head = parseInt(await d.rpc.call<string>('eth_blockNumber', []), 16)
  let reversed = 0
  for (const row of await d.store.recentEntries(head - window)) {
    const tx = row.key.split(':')[1]
    const receipt = await d.rpc.call<{ blockHash: string } | null>('eth_getTransactionReceipt', [tx])
    if (receipt && receipt.blockHash === row.blockHash) continue
    if (await d.store.reverse(row.key)) reversed++
  }
  return reversed
}
