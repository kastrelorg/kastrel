'use client'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { change, fundingExtremes, movers, totals, yearly, type MarketRow, type Venue } from '@kastrel/market'
import { anyPrice, num, pct, signedPct, usdCompact, when } from '../lib/format.ts'
import { isCoin, rest } from '../lib/live.ts'
import { loadPositioning } from '../lib/positioning.ts'
import { usePoll } from '../lib/use-poll.ts'
import { view } from '../lib/view.ts'
import { CrowdCard } from './CrowdCard.tsx'
import { LiqCard } from './LiqCard.tsx'

/** A move or a funding rate on a market this thin says nothing about the market. */
const MIN_VOLUME = 1_000_000
const MIN_OPEN = 1_000_000
const FIRST = 25

type Sort = 'dayVolume' | 'change' | 'openInterest' | 'funding'
const COLUMNS: [Sort, string][] = [['change', '24h'], ['dayVolume', 'Volume, 24h'], ['openInterest', 'Open interest'], ['funding', 'Funding, per year']]

const loadMarkets = () => rest.markets()
const loadFunding = () => rest.predictedFundings()

/** The coins Kastrel charts open their chart; every other coin is only listed. */
function Market({ coin }: { coin: string }) {
  if (!isCoin(coin)) return <b>{coin}</b>
  return (
    <span className="mkt-name">
      <b>{coin}</b>
      <Link className="mini" href="/app" onClick={() => view.update(v => ({ ...v, coin }))} title={`Open the ${coin} chart`}>Chart</Link>
    </span>
  )
}

const Change = ({ x }: { x: number | null }) => (x === null ? <span className="mute">New</span> : <span className={x >= 0 ? 'up' : 'down'}>{signedPct(x)}</span>)
const Funding = ({ hourly }: { hourly: number | undefined }) =>
  hourly === undefined ? <span className="mute">Not listed</span> : <span className={hourly >= 0 ? 'up' : 'down'}>{signedPct(yearly(hourly), 1)}</span>

export function MarketStats() {
  const m = usePoll(loadMarkets, 30_000)
  const f = usePoll(loadFunding, 60_000)
  const p = usePoll(loadPositioning, 300_000)

  if (!m.data) {
    return m.failed
      ? <section className="card empty-card"><p>The markets did not load from Hyperliquid.</p><button className="btn" onClick={m.retry}>Try again</button></section>
      : <section className="card empty-card"><span className="loader">Reading every market on Hyperliquid</span></section>
  }
  const rows = m.data
  const t = totals(rows)
  const crowd = p.data?.crowd
  const share = crowd && crowd.long.size + crowd.short.size > 0 ? crowd.long.size / (crowd.long.size + crowd.short.size) : null
  return (
    <>
      <dl className="tiles">
        <div><dt>Volume, 24h</dt><dd>{usdCompact(t.volume)} <span className="mute">{t.traded} markets</span></dd></div>
        <div><dt>Open interest</dt><dd>{usdCompact(t.openInterest)}</dd></div>
        <div><dt>Big accounts, long</dt><dd>{share !== null ? <>{pct(share, 0)} <span className="mute">of {usdCompact(crowd!.long.size + crowd!.short.size)} held</span></> : p.failed ? <span className="mute">Not read</span> : '...'}</dd></div>
        <div><dt>Funding, per year</dt><dd><span className={t.funding >= 0 ? 'up' : 'down'}>{signedPct(yearly(t.funding), 1)}</span> <span className="mute">{t.funding >= 0 ? 'longs pay' : 'shorts pay'}</span></dd></div>
      </dl>
      <p className="read-at">
        <span className="mute">Hyperliquid perps, read {when(m.at)} UTC, every 30 seconds.</span>
        {m.failed && <span className="warn"> The last refresh failed; these numbers are from then.</span>}
      </p>
      <CrowdCard p={p} />
      {p.data && <LiqCard data={p.data} rows={rows} />}
      <VolumeTable rows={rows} total={t.volume} funding={f.data} />
      <div className="split">
        <Movers rows={rows} />
        <FundingCard rows={rows} other={f.data} failed={f.failed} retry={f.retry} />
      </div>
      <p className="fine wide">Prices, volume, open interest and funding come from Hyperliquid&apos;s public data, its main market only. Funding on Binance and Bybit is the next rate as Hyperliquid reports it, turned into a yearly rate so exchanges that charge every 8 hours compare with one that charges every hour. Nothing here is advice.</p>
    </>
  )
}

function VolumeTable({ rows, total, funding }: { rows: MarketRow[]; total: number; funding: Map<string, Partial<Record<Venue, number>>> | null }) {
  const [sort, setSort] = useState<{ by: Sort; up: boolean }>({ by: 'dayVolume', up: false })
  const [find, setFind] = useState('')
  const [all, setAll] = useState(false)
  const sorted = useMemo(() => {
    const key = (r: MarketRow) => (sort.by === 'change' ? change(r) : r[sort.by])
    // a market with no price a day ago has no change, and goes last whichever way the column sorts
    return [...rows].sort((a, b) => {
      const x = key(a), y = key(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      return sort.up ? x - y : y - x
    })
  }, [rows, sort])
  const rank = useMemo(() => new Map([...rows].sort((a, b) => b.dayVolume - a.dayVolume).map((r, i) => [r.coin, i + 1])), [rows])
  const q = find.trim().toUpperCase()
  const found = q ? sorted.filter(r => r.coin.toUpperCase().includes(q)) : sorted
  const shown = all || q ? found : found.slice(0, FIRST)
  const top = Math.max(...rows.map(r => r.dayVolume), 1)
  const by = (s: Sort) => setSort(o => ({ by: s, up: o.by === s ? !o.up : false }))

  return (
    <section className="card flush">
      <div className="card-bar">
        <h2>Volume by market, 24 hours</h2>
        <input className="find" type="search" placeholder="Find a coin" aria-label="Find a coin" value={find} onChange={e => setFind(e.target.value)} />
      </div>
      <div className="scroll-x">
        <table className="data vol">
          <thead><tr>
            <th title="Rank by volume">#</th><th>Market</th><th>Price</th>
            {COLUMNS.map(([s, name]) => (
              <th key={s} aria-sort={sort.by === s ? (sort.up ? 'ascending' : 'descending') : undefined}>
                <button className="sort" onClick={() => by(s)}>{name}<i aria-hidden>{sort.by === s ? (sort.up ? '\u2191' : '\u2193') : ''}</i></button>
              </th>
            ))}
            <th>Share of volume</th><th>Binance funding</th><th>Max leverage</th>
          </tr></thead>
          <tbody>{shown.map(r => (
            <tr key={r.coin}>
              <td className="mute">{rank.get(r.coin)}</td>
              <td><Market coin={r.coin} /></td>
              <td>{anyPrice(r.mark)}</td>
              <td><Change x={change(r)} /></td>
              <td>{usdCompact(r.dayVolume)}</td>
              <td>{usdCompact(r.openInterest)}</td>
              <td><Funding hourly={r.funding} /></td>
              <td className="share-cell"><span className="share" aria-hidden><i style={{ transform: `scaleX(${r.dayVolume / top})` }} /></span>{total > 0 ? pct(r.dayVolume / total, 1) : ''}</td>
              <td>{funding ? <Funding hourly={funding.get(r.coin)?.binance} /> : <span className="mute">...</span>}</td>
              <td>{num(r.maxLeverage, 0)}x</td>
            </tr>
          ))}</tbody>
        </table>
        {!found.length && <p className="empty">No market called {find.trim()} on Hyperliquid.</p>}
      </div>
      {!q && found.length > FIRST && <div className="card-foot"><button className="btn" onClick={() => setAll(!all)}>{all ? `Top ${FIRST} only` : `All ${found.length} markets`}</button></div>}
    </section>
  )
}

function Movers({ rows }: { rows: MarketRow[] }) {
  const { up, down } = movers(rows, MIN_VOLUME)
  const list = (name: string, xs: typeof up) => (
    <div>
      <h3>{name}</h3>
      {xs.length
        ? <table className="data mini-table"><tbody>{xs.map(r => <tr key={r.coin}><td><Market coin={r.coin} /></td><td><Change x={r.change} /></td><td className="mute">{usdCompact(r.dayVolume)}</td></tr>)}</tbody></table>
        : <p className="empty">No market moved this way.</p>}
    </div>
  )
  return (
    <section className="card">
      <h2>Biggest moves, 24 hours</h2>
      <p className="mute">Markets with at least {usdCompact(MIN_VOLUME)} traded, with their volume.</p>
      <div className="pair">{list('Up most', up)}{list('Down most', down)}</div>
    </section>
  )
}

function FundingCard({ rows, other, failed, retry }: { rows: MarketRow[]; other: Map<string, Partial<Record<Venue, number>>> | null; failed: boolean; retry(): void }) {
  const { longsPay, shortsPay } = fundingExtremes(rows, MIN_OPEN)
  const list = (name: string, xs: MarketRow[]) => (
    <div>
      <h3>{name}</h3>
      {xs.length
        ? (
          <table className="data mini-table">
            <thead><tr><th>Market</th><th>Hyperliquid</th><th>Binance</th><th>Bybit</th></tr></thead>
            <tbody>{xs.map(r => {
              const o = other?.get(r.coin)
              return <tr key={r.coin}><td><Market coin={r.coin} /></td><td><Funding hourly={r.funding} /></td><td>{other ? <Funding hourly={o?.binance} /> : '...'}</td><td>{other ? <Funding hourly={o?.bybit} /> : '...'}</td></tr>
            })}</tbody>
          </table>
        )
        : <p className="empty">Nobody pays this way right now.</p>}
    </div>
  )
  return (
    <section className="card">
      <h2>Funding, per year</h2>
      <p className="mute">Above zero, longs pay shorts. About +11% is the resting rate on all three exchanges, what longs pay when neither side is crowded. Markets with at least {usdCompact(MIN_OPEN)} open.</p>
      {failed && !other && <p className="warn">Funding on Binance and Bybit did not load. <button className="go" onClick={retry}>Try again</button></p>}
      <div className="pair stack">{list('Longs pay the most', longsPay)}{list('Shorts pay the most', shortsPay)}</div>
    </section>
  )
}
