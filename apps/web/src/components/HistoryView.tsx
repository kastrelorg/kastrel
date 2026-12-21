'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { account } from '../lib/account.ts'
import { anyPrice, duration, num, pct, signedPct, signedUsd, usd, usdCompact, when } from '../lib/format.ts'
import type { ClosedTrade } from '../lib/ledger.ts'
import type { PublicHistory, PublicPosition, PublicTrade, Trader } from '../lib/public-history.ts'
import { saved } from '../lib/saved.ts'
import { useSignal } from '../lib/signal.ts'
import { ClosedTable } from './ClosedTable.tsx'
import { Icon } from './icons.tsx'

export function HistoryView() {
  const [tab, setTab] = useState<'yours' | 'public'>('public')
  const n = useSignal(account).history.length
  return (
    <>
      <header className="page-head with-tabs">
        <div><h1>Position history</h1><p>Yours, and everyone who trades in public. Losses included.</p></div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'public'} onClick={() => setTab('public')}>Public</button>
          <button role="tab" aria-selected={tab === 'yours'} onClick={() => setTab('yours')}>Yours{n > 0 && <small>{n}</small>}</button>
        </div>
      </header>
      {tab === 'yours' ? <Yours /> : <Public />}
    </>
  )
}

// ---- yours

function csv(rows: ClosedTrade[]) {
  const head = ['closed_utc', 'opened_utc', 'market', 'side', 'leverage', 'opened_by', 'entry', 'exit', 'quantity', 'margin_usd', 'fees_usd', 'funding_usd', 'net_usd', 'return_on_margin', 'closed_by']
  const body = rows.map(t => [new Date(t.closedAt).toISOString(), new Date(t.openedAt).toISOString(), t.market, t.side, t.leverage, t.openedBy, t.entry, t.exit, t.qty, t.margin, t.fees, t.funding, t.net, t.roe, t.reason])
  const url = URL.createObjectURL(new Blob([[head, ...body].map(r => r.join(',')).join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `kastrel-history-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function Yours() {
  const rows = useSignal(account).history
  if (!rows.length) return <section className="card empty-card"><p>You have not closed a position yet. Trades you make on the practice account are kept in this browser and listed here.</p></section>
  const net = rows.reduce((a, t) => a + t.net, 0)
  const wins = rows.filter(t => t.net > 0).length
  const costs = rows.reduce((a, t) => a + t.fees + t.funding, 0)
  const worst = rows.reduce((a, t) => Math.min(a, t.net), 0)
  return (
    <>
      <dl className="tiles">
        <div><dt>Net</dt><dd className={net >= 0 ? 'up' : 'down'}>{signedUsd(net)}</dd></div>
        <div><dt>Won</dt><dd>{pct(wins / rows.length, 0)} <span className="mute">of {rows.length}</span></dd></div>
        <div><dt>Fees and funding</dt><dd>{usd(costs)}</dd></div>
        <div><dt>Worst trade</dt><dd>{worst < 0 ? signedUsd(worst) : 'None lost'}</dd></div>
      </dl>
      <section className="card flush">
        <div className="card-bar"><span className="mute">Practice account, kept in this browser</span><button className="btn" onClick={() => csv(rows)}>Download CSV</button></div>
        <div className="scroll-x"><ClosedTable rows={rows.slice(0, 300)} /></div>
      </section>
    </>
  )
}

// ---- public, with the X-linked traders marked inside it

const FOLLOW = 'kastrel.follow.v1'
type Filter = 'all' | 'kol' | 'following'

function Public() {
  const [data, setData] = useState<PublicHistory | null>(null)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState(false)
  const [only, setOnly] = useState<string | null>(null)
  const [follows, setFollows] = useState<string[]>([])

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const r = await fetch('/api/public-history')
      if (!r.ok) throw new Error(`public history ${r.status}`)
      setData(await r.json() as PublicHistory)
    } catch (e) {
      console.error(e)
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
    try {
      setFollows(JSON.parse(saved(FOLLOW) ?? '[]') as string[])
    } catch (e) {
      console.warn('follow list ignored', e)
    }
  }, [load])

  const toggle = (address: string) => {
    const next = follows.includes(address) ? follows.filter(a => a !== address) : [...follows, address]
    setFollows(next)
    localStorage.setItem(FOLLOW, JSON.stringify(next))
  }

  const by = useMemo(() => new Map(data?.traders.map(t => [t.address, t])), [data])
  const show = (address: string) => (only ? address === only : filter === 'all' || (filter === 'kol' ? !!by.get(address)?.x : follows.includes(address)))

  if (failed) return <section className="card empty-card"><p>The public history did not load from Hyperliquid.</p><button className="btn" onClick={() => void load()}>Try again</button></section>
  if (!data) return <section className="card empty-card"><span className="loader">Rebuilding trades from public fills</span></section>

  const trades = data.trades.filter(t => show(t.trader))
  const positions = data.open.filter(t => show(t.trader))
  const person = only ? by.get(only) : undefined
  const who = (t: Trader) => <Who t={t} on={follows.includes(t.address)} toggle={() => toggle(t.address)} pick={() => setOnly(t.address)} />
  const nothing = filter === 'following' && !follows.length && !only ? 'You follow nobody yet. Use the star next to a name.' : open ? 'Nobody in this list has a position open.' : `No position was closed in the last ${data.windowDays} days.`

  return (
    <>
      <div className="filters">
        <div className="seg" role="group" aria-label="Who">
          {([['all', 'Everyone'], ['kol', 'KOL'], ['following', 'Following']] as const).map(([id, name]) => <button key={id} aria-pressed={!only && filter === id} onClick={() => { setOnly(null); setFilter(id) }}>{name}</button>)}
        </div>
        <div className="seg" role="group" aria-label="Which positions">
          <button aria-pressed={!open} onClick={() => setOpen(false)}>Closed</button>
          <button aria-pressed={open} onClick={() => setOpen(true)}>Open now<small>{positions.length}</small></button>
        </div>
        <span className="mute">Read {when(data.asOf)} UTC, last {data.windowDays} days</span>
      </div>
      {data.failed.length > 0 && <p className="warn">Could not read {data.failed.join(', ')} this time. Their trades are missing here, not absent.</p>}
      {person && <Person t={person} trades={trades} open={positions} back={() => setOnly(null)} days={data.windowDays} />}
      <section className="card flush">
        <div className="scroll-x">
          {open
            ? positions.length ? <OpenTable rows={positions} by={by} who={who} /> : <p className="empty">{nothing}</p>
            : trades.length ? <TradeTable rows={trades.slice(0, 250)} by={by} who={who} /> : <p className="empty">{nothing}</p>}
        </div>
      </section>
      <p className="fine wide">Rebuilt from public fills on Hyperliquid, so nobody here chose which trades to show. The KOL badge means the owner put an X handle in their own account name. Kastrel has not checked that the handle is theirs. Nothing here is advice. Linking your own X account comes with sign-in, which is not open yet.</p>
    </>
  )
}

function Who({ t, on, toggle, pick }: { t: Trader; on: boolean; toggle(): void; pick(): void }) {
  const name = t.x ? `@${t.x}` : t.name
  return (
    <span className="who">
      <button className={`star ${on ? 'on' : ''}`} aria-pressed={on} aria-label={on ? `Unfollow ${name}` : `Follow ${name}`} onClick={toggle}>{Icon.star}</button>
      <button className="go" onClick={pick}>{name}</button>
      {t.x && <a className="kol" href={`https://x.com/${t.x}`} target="_blank" rel="noopener noreferrer nofollow" title={`Opens x.com/${t.x}. Self-declared, not checked by Kastrel.`}>KOL</a>}
    </span>
  )
}

function Person({ t, trades, open, back, days }: { t: Trader; trades: PublicTrade[]; open: PublicPosition[]; back(): void; days: number }) {
  const net = trades.reduce((a, x) => a + x.net, 0)
  const wins = trades.filter(x => x.net > 0).length
  return (
    <section className="card person">
      <div><h2>{t.x ? `@${t.x}` : t.name}</h2>
        <p className="mute">{t.x ? 'Self-declared X handle. ' : ''}<a href={`https://app.hyperliquid.xyz/explorer/address/${t.address}`} target="_blank" rel="noopener noreferrer nofollow" className="num">{t.address.slice(0, 6)}...{t.address.slice(-4)}</a></p></div>
      <dl className="tiles in">
        <div><dt>Net, {days} days</dt><dd className={net >= 0 ? 'up' : 'down'}>{signedUsd(net)}</dd></div>
        <div><dt>Won</dt><dd>{trades.length ? pct(wins / trades.length, 0) : 'None'} <span className="mute">of {trades.length}</span></dd></div>
        <div><dt>Open now</dt><dd>{open.length} <span className="mute">{usdCompact(open.reduce((a, p) => a + p.size, 0))}</span></dd></div>
      </dl>
      <button className="btn" onClick={back}>Everyone</button>
    </section>
  )
}

type Rows<T> = { rows: T[]; by: Map<string, Trader>; who(t: Trader): React.ReactNode }
/** "xyz:GOOGL" is GOOGL on xyz, one of the venues built on Hyperliquid. */
function Coin({ coin }: { coin: string }) {
  const [name, dex] = coin.split(':').reverse()
  return <>{name}{dex && <span className="mute"> {dex}</span>}</>
}
const SideTag = ({ side }: { side: 'long' | 'short' }) => <b className={side === 'long' ? 'up' : 'down'}>{side === 'long' ? 'Long' : 'Short'}</b>

const TradeTable = ({ rows, by, who }: Rows<PublicTrade>) => (
  <table className="data">
    <thead><tr><th>Trader</th><th>Market</th><th>Size</th><th>Entry</th><th>Exit</th><th>Held</th><th>Closed, UTC</th><th>Net</th></tr></thead>
    <tbody>{rows.map(t => (
      <tr key={t.id}><td>{who(by.get(t.trader)!)}</td><td><SideTag side={t.side} /> <Coin coin={t.coin} /></td><td>{usdCompact(t.size)}</td><td>{anyPrice(t.entry)}</td><td>{anyPrice(t.exit)}</td>
        <td>{t.openedAt ? duration(t.closedAt - t.openedAt) : <span className="mute" title="Opened before this window">Longer</span>}</td><td>{when(t.closedAt)}</td>
        <td className={t.net >= 0 ? 'up' : 'down'}><b>{signedUsd(t.net)}</b> {t.size > 0 && signedPct(t.net / t.size)}</td></tr>
    ))}</tbody>
  </table>
)

const OpenTable = ({ rows, by, who }: Rows<PublicPosition>) => (
  <table className="data">
    <thead><tr><th>Trader</th><th>Market</th><th>Size</th><th>Leverage</th><th>Entry</th><th>Open PnL</th></tr></thead>
    <tbody>{rows.map(p => (
      <tr key={p.id}><td>{who(by.get(p.trader)!)}</td><td><SideTag side={p.side} /> <Coin coin={p.coin} /></td><td>{usdCompact(p.size)}</td><td>{num(p.leverage, 0)}x</td><td>{anyPrice(p.entry)}</td>
        <td className={p.pnl >= 0 ? 'up' : 'down'}><b>{signedUsd(p.pnl)}</b> {signedPct(p.roe)}</td></tr>
    ))}</tbody>
  </table>
)
