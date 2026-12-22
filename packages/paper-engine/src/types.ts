export type Side = 'long' | 'short'
export type Actor = 'user' | 'agent'
export type CloseReason = 'user' | 'agent' | 'take_profit' | 'stop_loss' | 'liquidation'

export interface RiskTier {
  maxLeverage: number
  maxNotional: number
}

export interface Market {
  id: string
  maxLeverage: number
  minNotional: number
  /** fraction of notional per side, standard mode only */
  takerFee: number
  /** leverage above this runs in degen mode */
  degenFrom: number
  /** fraction of positive pnl taken at close in degen mode */
  degenProfitFee: number
  /** degen profit only counts after this hold */
  minHoldMs: number
  /** ascending by maxLeverage; the first tier that fits the leverage caps notional */
  tiers: RiskTier[]
}

export interface Level {
  price: number
  /** base units */
  size: number
}

export interface Book {
  bids: Level[]
  asks: Level[]
}

export interface Quote {
  spot: number
  mark: number
  ts: number
  book?: Book
  /** pool breaker tripped: no opens, no stops, no liquidations until it clears */
  halted?: boolean
}

export interface Position {
  id: string
  /** the position this was cut from in a partial close; all of its parts are one trade */
  partOf?: string
  account: string
  market: string
  side: Side
  qty: number
  entry: number
  margin: number
  leverage: number
  degen: boolean
  openedAt: number
  openedBy: Actor
  takeProfit?: number
  stopLoss?: number
  /** the stop follows the best mark at this distance, as a fraction of price; it only ever tightens */
  trail?: number
  feesPaid: number
  fundingPaid: number
  /** best and worst mark move seen, as a fraction of entry in the position's favour */
  mfe: number
  mae: number
}

export interface Order {
  id: string
  account: string
  market: string
  side: Side
  kind: 'limit' | 'stop'
  trigger: number
  margin: number
  leverage: number
  takeProfit?: number
  stopLoss?: number
  createdAt: number
  placedBy: Actor
}

export interface OpenRequest {
  account: string
  market: string
  side: Side
  margin: number
  leverage: number
  takeProfit?: number
  stopLoss?: number
  by: Actor
}

export interface StopChange {
  stopLoss?: number
  takeProfit?: number
  trail?: number
}

export type EngineEvent =
  | { type: 'opened'; at: number; position: Position; fill: number; fee: number }
  | {
      type: 'closed'
      at: number
      position: Position
      fill: number
      pnl: number
      fee: number
      payout: number
      reason: CloseReason
      forfeited: boolean
    }
  | { type: 'funding'; at: number; positionId: string; amount: number }
  | { type: 'order_triggered'; at: number; orderId: string }
  | { type: 'rejected'; at: number; reason: string }

export interface State {
  balances: Map<string, number>
  positions: Map<string, Position>
  orders: Map<string, Order>
}

export interface Ctx {
  market: Market
  quote: Quote
  now: number
  id: () => string
}
