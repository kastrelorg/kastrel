'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { access, account } from '../lib/account.ts'
import { link } from '../lib/live.ts'
import { usd } from '../lib/format.ts'
import { useSignal } from '../lib/signal.ts'
import { useEquity } from '../lib/use-equity.ts'
import { Logo } from './icons.tsx'

const PAGES = [['/app', 'Trade'], ['/app/stats', 'Stats'], ['/app/history', 'History'], ['/app/season', 'Season'], ['/app/wallet', 'Wallet']] as const
const LINK = { connecting: 'Connecting', live: 'Live', down: 'Reconnecting' }

export function Topbar() {
  const path = usePathname()
  const state = useSignal(link)
  const ready = useSignal(access) !== 'loading'
  const s = useSignal(account)
  const equity = useEquity()
  const [whole, cents] = equity === null ? [] : usd(equity).split('.')
  return (
    <header className="topbar">
      {/* the landing page is a static file outside the app router */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="brand" href="/" aria-label="Kastrel home"><Logo /><span>Kastrel</span></a>
      <nav aria-label="Main">
        {PAGES.map(([href, name]) => <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{name}</Link>)}
        <Link className="to-docs" href="/docs">Docs</Link>
      </nav>
      <div className="top-right">
        <span className={`link ${state}`} title="Prices from Hyperliquid"><i />{LINK[state]}</span>
        <div className="equity" title="Practice money. It lives in this browser and cannot be withdrawn.">
          <small>Practice equity</small>
          <b>{!ready ? '...' : whole === undefined ? <>Waiting<span> for prices</span></> : <>{whole}<span>.{cents}</span></>}</b>
        </div>
        {s.breach && <Link className="tag bad" href="/app/season">Run over</Link>}
      </div>
    </header>
  )
}
