'use client'
import { useEffect, useState } from 'react'
import { clock, pct, price, signedPct, usdCompact } from '../lib/format.ts'
import { COINS, ctxs, type Coin } from '../lib/live.ts'
import { useSignal } from '../lib/signal.ts'
import { marketId, view } from '../lib/view.ts'

function Tab({ coin, on }: { coin: Coin; on: boolean }) {
  const c = useSignal(ctxs[coin])
  const move = c && c.prevDay > 0 ? c.mark / c.prevDay - 1 : null
  return (
    <button className="mkt" aria-pressed={on} onClick={() => view.update(v => ({ ...v, coin }))}>
      <b>{coin}</b>
      <span className="num">{c ? price(marketId(coin), c.mark) : '...'}</span>
      {move !== null && <span className={`num ${move >= 0 ? 'up' : 'down'}`}>{signedPct(move)}</span>}
    </button>
  )
}

function FundingClock() {
  const [left, setLeft] = useState('')
  useEffect(() => {
    const tick = () => setLeft(clock(3_600_000 - (Date.now() % 3_600_000)))
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [])
  return <>{left}</>
}

export function MarketBar() {
  const { coin } = useSignal(view)
  const c = useSignal(ctxs[coin])
  const px = (x: number) => price(marketId(coin), x)
  return (
    <section className="marketbar" aria-label="Markets">
      <div className="mkts">
        {COINS.map(x => <Tab key={x} coin={x} on={x === coin} />)}
        <button className="mkt soon" disabled title="Opens when the KASTR pool exists on Robinhood Chain"><b>KASTR</b><span>No pool yet</span></button>
      </div>
      <dl className="stats">
        <div><dt>Mark</dt><dd>{c ? px(c.mark) : '...'}</dd></div>
        <div><dt>Oracle</dt><dd>{c ? px(c.oracle) : '...'}</dd></div>
        <div><dt>24h volume</dt><dd>{c ? usdCompact(c.dayVolume) : '...'}</dd></div>
        <div><dt>Open interest</dt><dd>{c ? usdCompact(c.openInterest * c.mark) : '...'}</dd></div>
        <div><dt>Funding, 1h</dt><dd>{c ? <span className={c.funding >= 0 ? 'up' : 'down'}>{pct(c.funding, 4)}</span> : '...'} <span className="mute"><FundingClock /></span></dd></div>
      </dl>
    </section>
  )
}
