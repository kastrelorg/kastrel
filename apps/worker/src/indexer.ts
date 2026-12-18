import { hex, type Rpc } from './rpc.ts'
import type { DepositRow, Store } from './store.ts'

/*
 * Credits ERC20 deposits into user vaults on Elysium. Only blocks `confirmations` deep are read,
 * each transfer is keyed by chain, tx and log index so it can never credit twice, and recently
 * credited deposits are re-checked so a replaced block reverses its credit.
 *
 * Native HYPE (the gas token) emits no Transfer log; it needs balance tracking or a WHYPE-only
 * rule. That choice is open, so native deposits are not credited here.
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
  confirmations: number
  /** most blocks one eth_getLogs may span; providers cap this */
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

export async function scanOnce(cfg: IndexerConfig, d: IndexerDeps): Promise<{ from: number; to: number; credited: number } | null> {
  const head = parseInt(await d.rpc.call<string>('eth_blockNumber', []), 16)
  const safe = head - cfg.confirmations
  const from = (await d.store.cursor(CURSOR)) ?? safe
  if (from > safe) return null
  const to = Math.min(safe, from + cfg.maxRange - 1)

  const logs = await d.rpc.call<Log[]>('eth_getLogs', [{
    fromBlock: hex(from), toBlock: hex(to), address: cfg.tokens.map(t => t.address), topics: [TRANSFER_TOPIC],
  }])
  const vaults = await d.store.vaults()
  let credited = 0
  for (const log of logs) {
    const recipient = `0x${log.topics[2]?.slice(26)}`.toLowerCase()
    const account = vaults.get(recipient)
    if (!account) continue
    const token = cfg.tokens.find(t => t.address.toLowerCase() === log.address.toLowerCase())
    if (!token) continue
    const amount = BigInt(log.data)
    // priced before anything is written: no price means the whole scan retries, nothing half-done
    const usd =(Number(amount) / 10 ** token.decimals) * (await d.priceUsd(token.symbol))
    const row: DepositRow = {
      key: `${cfg.chainId}:${log.transactionHash}:${parseInt(log.logIndex, 16)}`,
      account, token: token.symbol, amount, usd, block: parseInt(log.blockNumber, 16), blockHash: log.blockHash,
    }
    if (await d.store.hasDeposit(row.key)) continue
    // credit before recording: a crash in between retries into a no-op credit, never into a lost deposit
    await d.credit(account, usd, row.key)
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
