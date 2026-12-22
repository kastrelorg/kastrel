'use client'
import { useState } from 'react'
import { account } from '../lib/account.ts'
import { useSignal } from '../lib/signal.ts'
import { MarketStats } from './MarketStats.tsx'
import { MyStats } from './MyStats.tsx'

export function StatsView() {
  const [tab, setTab] = useState<'market' | 'yours'>('market')
  const n = useSignal(account).history.length
  return (
    <>
      <header className="page-head with-tabs">
        <div><h1>Stats</h1><p>The whole Hyperliquid market, read live, and how your own trading adds up.</p></div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'market'} onClick={() => setTab('market')}>Market</button>
          <button role="tab" aria-selected={tab === 'yours'} onClick={() => setTab('yours')}>Yours{n > 0 && <small>{n}</small>}</button>
        </div>
      </header>
      {tab === 'market' ? <MarketStats /> : <MyStats />}
    </>
  )
}
