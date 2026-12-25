import { decodeWalletLog, NATIVE, WALLET_TOPICS } from '@kastrel/chain'
import { hex, type Rpc } from './rpc.ts'
import type { ChainRow, Store } from './store.ts'

/*
 * Reads what happens in users' Kastrel wallets on Robinhood Chain and posts it to the ledger as on-chain
 * assets: deposits in, the owner's withdrawals out, swaps inside the wallet. None of it touches the
 * paper balance, which is the season's equal start.
 *
 * Only final blocks are read, each entry is keyed by chain, tx and log index so it is posted once,
 * and recent entries are re-checked so a replaced block reverses them and is read again.
 *
 * A wallet can be created and paid into before the app hears of it, so what happened in a new one is
 * read from the factory's block on.
 *
 * Robinhood Chain is an Arbitrum rollup with ~0.12 s blocks, so a confirmation count means little.
 * Its `safe` tag is the last block posted to Ethereum (about 13 minutes behind the head), and that
 * is the line we post at.
 *
 * Sources:
 * - ERC20 deposits: Transfer logs into a wallet, except the ones that are a leg of that wallet's own
 *   swap in the same transaction (the pool manager paying out), which the Swapped event covers.
 * - Native ETH deposits: the wallet's NativeReceived, since a plain send emits no log.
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
  /** the gas token; leave out to ignore native ETH */
  native?: { symbol: string; decimals: number }
  /** 'safe' reads up to the node's safe block; a number reads that many blocks behind the head */
  finality: 'safe' | number
  /** most blocks one eth_getLogs may span; halved on the fly when the node's log count cap bites */
  maxRange: number
  /** the factory's block: no wallet did anything before it */
  since: number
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

// Robinhood Chain's public RPC caps a query at 10,000 logs and 10 million blocks, and other nodes say it in other words
const TOO_MANY = /limit exceeded|exceeds limit|query spans|too many|more than \d+ results|response size/i

type Filter = Record<string, unknown>

/**
 * eth_getLogs over [from, to], split in halves while the node refuses for size. A single block that is
 * still too big is asked for again through the `narrow` filters, and throws when there are none.
 */
export async function getLogsSplit<T>(rpc: Rpc, filter: Filter, from: number, to: number, narrow: Filter[] = []): Promise<T[]> {
  try {
    return await rpc.call<T[]>('eth_getLogs', [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }])
  } catch (err) {
    if (!TOO_MANY.test(String((err as Error).message)) || (from === to && !narrow.length)) throw err
    if (from === to) return logsOf<T>(rpc, narrow, from, to)
    const mid = Math.floor((from + to) / 2)
    return [...(await getLogsSplit<T>(rpc, filter, from, mid, narrow)), ...(await getLogsSplit<T>(rpc, filter, mid + 1, to, narrow))]
  }
}

async function logsOf<T>(rpc: Rpc, filters: Filter[], from: number, to: number): Promise<T[]> {
  const out: T[] = []
  for (const f of filters) for (const l of await getLogsSplit<T>(rpc, f, from, to)) out.push(l)
  return out
}

type Draft = { row: Omit<ChainRow, 'usd'>; symbol: string; decimals: number }

const addr = (topic: string | undefined) => `0x${(topic ?? '').slice(26)}`.toLowerCase()
const topicOf = (address: string) => `0x${address.slice(2).padStart(64, '0')}`
/** wallets named in one query */
const PER_QUERY = 500

export async function scanOnce(cfg: IndexerConfig, d: IndexerDeps): Promise<{ from: number; to: number; posted: number } | null> {
  const safe = await finalHead(d.rpc, cfg.finality)
  const from = (await d.store.cursor(CURSOR)) ?? safe
  let posted = 0
  for (const [address, account] of await d.store.newWallets()) {
    if (from > cfg.since) posted += await post(d, await read(cfg, d.rpc, new Map([[address, account]]), cfg.since, from - 1, true))
    await d.store.caughtUp(address)
  }
  if (from > safe) return null
  const to = Math.min(safe, from + cfg.maxRange - 1)
  posted += await post(d, await read(cfg, d.rpc, await d.store.wallets(), from, to))
  await d.store.setCursor(CURSOR, to + 1)
  return { from, to, posted }
}

/** `named` asks for these wallets only, which is what a long range of blocks needs. */
async function read(cfg: IndexerConfig, rpc: Rpc, wallets: Map<string, string>, from: number, to: number, named = false): Promise<Draft[]> {
  const groups: string[][] = []
  for (let i = 0; i < wallets.size; i += PER_QUERY) groups.push([...wallets.keys()].slice(i, i + PER_QUERY))
  // There are too many wallets to name in every query, so the emitter is matched here. But anyone can
  // fill a block with look-alike events until the node refuses it, and then the wallets are named after all.
  const logsIn = (wide: Filter, narrow: Filter[]) => (named ? logsOf<Log>(rpc, narrow, from, to) : getLogsSplit<Log>(rpc, wide, from, to, narrow))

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
        block: parseInt(log.blockNumber, 16), logIndex, blockHash: log.blockHash,
      },
      symbol: asset.symbol, decimals: asset.decimals,
    })
  }

  const topics = [Object.values(WALLET_TOPICS)]
  const walletLogs = await logsIn({ topics }, groups.map(address => ({ address, topics })))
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
    const address = cfg.tokens.map(t => t.address)
    const logs = await logsIn({ address, topics: [TRANSFER_TOPIC] }, groups.map(g => ({ address, topics: [TRANSFER_TOPIC, null, g.map(topicOf)] })))
    for (const log of logs) {
      const dest = addr(log.topics[2])
      const account = wallets.get(dest)
      if (!account || addr(log.topics[1]) === dest || swapTxs.has(`${log.transactionHash}:${dest}`)) continue
      draft(log, '', account, 'deposit', log.address, BigInt(log.data), addr(log.topics[1]))
    }
  }
  return drafts.sort((a, b) => a.row.block - b.row.block || a.row.logIndex - b.row.logIndex || a.row.key.localeCompare(b.row.key))
}

async function post(d: IndexerDeps, drafts: Draft[]): Promise<number> {
  // all priced before anything is written: a missing price retries the whole range, nothing half-done
  const rows: ChainRow[] = []
  for (const x of drafts) rows.push({ ...x.row, usd: (Number(x.row.amount) / 10 ** x.decimals) * (await d.priceUsd(x.symbol)) })
  let posted = 0
  // each post writes the entry and its ledger row together; a key already posted is a no-op
  for (const row of rows) if (await d.store.post(row)) posted++
  return posted
}

/**
 * Re-checks entries from the last `window` blocks: another hash at the same height means the block was
 * replaced. Never run it next to scanOnce, both move the cursor.
 */
export async function recheck(d: IndexerDeps, window: number): Promise<number> {
  const start = parseInt(await d.rpc.call<string>('eth_blockNumber', []), 16) - window
  const hashes = new Map<number, string | undefined>()
  const gone: ChainRow[] = []
  for (const row of await d.store.recentEntries(start)) {
    if (!hashes.has(row.block)) hashes.set(row.block, (await d.rpc.call<{ hash: string } | null>('eth_getBlockByNumber', [hex(row.block), false]))?.hash)
    const now = hashes.get(row.block)
    // no block is no answer: a node that lags behind must not take a deposit away
    if (now && now !== row.blockHash) gone.push(row)
  }
  if (!gone.length) return 0
  // The same transactions may be in other blocks now, earlier ones too, so the window is read again.
  // The cursor goes first: stopped halfway, the next run finds the same rows and does it again.
  const at = await d.store.cursor(CURSOR)
  if (at !== null && at > start) await d.store.setCursor(CURSOR, Math.max(0, start))
  let reversed = 0
  for (const row of gone) if (await d.store.reverse(row.key)) reversed++
  return reversed
}
