'use client'
import { useState } from 'react'
import { compact, num, price } from '../lib/format.ts'
import { books, tapes } from '../lib/live.ts'
import { useSignal } from '../lib/signal.ts'
import { marketId, ticket, view } from '../lib/view.ts'

// more than most windows have room for: each side is cut off where it runs out
const ROWS = 18
const clockUtc = (ms: number) => new Date(ms).toISOString().slice(11, 19)

function Side({ rows, market, kind, max }: { rows: { price: number; size: number; sum: number }[]; market: string; kind: 'ask' | 'bid'; max: number }) {
  return rows.map((r, i) => (
    // keyed by place, not price: the bar then glides to its new width instead of being rebuilt
    <button key={i} className={`lvl ${kind}`} title="Use this price" onClick={() => ticket.update(t => ({ ...t, type: t.type === 'market' ? 'limit' : t.type, price: String(r.price) }))}>
      <i style={{ transform: `scaleX(${r.sum / max})` }} />
      <span>{price(market, r.price)}</span><span>{compact(r.size * r.price)}</span><span>{compact(r.sum)}</span>
    </button>
  ))
}

export function BookPanel() {
  const { coin } = useSignal(view)
  const book = useSignal(books[coin])
  const tape = useSignal(tapes[coin])
  const [tab, setTab] = useState<'book' | 'trades'>('book')
  const market = marketId(coin)
  const stack = (ls: { price: number; size: number }[]) => {
    let sum = 0
    return ls.slice(0, ROWS).map(l => ({ ...l, sum: (sum += l.size * l.price) }))
  }
  const asks = stack(book?.asks ?? [])
  const bids = stack(book?.bids ?? [])
  const max = Math.max(asks.at(-1)?.sum ?? 1, bids.at(-1)?.sum ?? 1)
  const spread = asks[0] && bids[0] ? asks[0].price - bids[0].price : null

  return (
    <section className={`panel book show-${tab}`} aria-label="Order book and trades">
      <div className="tabs small" role="tablist">
        <button role="tab" aria-selected={tab === 'book'} onClick={() => setTab('book')}>Order book</button>
        <button role="tab" aria-selected={tab === 'trades'} onClick={() => setTab('trades')}>Trades</button>
      </div>
      <div className="book-side" data-agent-target="orderbook">
        <div className="cols"><span>Price</span><span>Size, $</span><span>Total, $</span></div>
        {book ? (
          <>
            <div className="asks-side"><Side rows={[...asks].reverse()} market={market} kind="ask" max={max} /></div>
            <div className="spread"><span>Spread</span><b>{spread === null ? '...' : price(market, spread)}</b><span>{spread === null ? '' : `${num((spread / asks[0].price) * 1e4, 2)} bps`}</span></div>
            <div className="bids-side"><Side rows={bids} market={market} kind="bid" max={max} /></div>
          </>
        ) : <p className="empty">Waiting for the order book.</p>}
      </div>
      <div className="tape" data-agent-target="trades">
        <div className="cols"><span>Price</span><span>Size, $</span><span>Time, UTC</span></div>
        <div className="scroll">
          {tape.map(t => (
            <div key={t.key} className="print"><span className={t.side === 'buy' ? 'up' : 'down'}>{price(market, t.price)}</span><span>{compact(t.size * t.price)}</span><span>{clockUtc(t.time)}</span></div>
          ))}
          {!tape.length && <p className="empty">No trades since you opened this page.</p>}
        </div>
      </div>
    </section>
  )
}
