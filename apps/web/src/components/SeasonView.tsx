'use client'
import { useState } from 'react'
import { DEFAULT_RULES } from '@kastrel/campaign'
import { access, account, say, startOver } from '../lib/account.ts'
import { pct, reasonText, usd, usdCompact, when } from '../lib/format.ts'
import { eligibleTrades, eligibleVolume } from '../lib/ledger.ts'
import { useSignal } from '../lib/signal.ts'
import { useEquity } from '../lib/use-equity.ts'

const { entry, risk, startBalanceUsd } = DEFAULT_RULES

function Meter({ name, value, of, text, danger }: { name: string; value: number; of: number; text: string; danger?: boolean }) {
  const share = Math.min(1, of > 0 ? value / of : 0)
  return (
    <div className={`meter ${danger ? 'danger' : ''}`}>
      <div><span>{name}</span><b className="num">{text}</b></div>
      <div className="track" role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={of} aria-valuenow={Math.min(value, of)} aria-valuetext={text}><i style={{ transform: `scaleX(${share})` }} /></div>
    </div>
  )
}

export function SeasonView() {
  const s = useSignal(account)
  const who = useSignal(access)
  const eq = useEquity()
  const [sure, setSure] = useState(false)
  const volume = eligibleVolume(s.history)
  const trades = eligibleTrades(s.history)
  const again = () => {
    if (!sure) return setSure(true)
    const r = startOver()
    setSure(false)
    say(r.ok ? `A new run with ${usd(startBalanceUsd, 0)}.` : reasonText(r.reason), r.ok ? 'good' : 'bad')
  }
  return (
    <>
      <header className="page-head"><h1>Season</h1><p>The first season has no date yet. The rules are set, and your practice run already plays by them.</p></header>
      {s.breach && <section className="card out"><h2>This run is over</h2><p>{s.breach === 'daily_loss' ? `The account fell ${pct(risk.maxDailyLoss, 0)} in one day.` : `The account fell ${pct(risk.maxDrawdown, 0)} from its highest point.`} In a season this would be final. In practice you can start again.</p></section>}
      <div className="split">
        <section className="card lit">
          <h2>Your practice run</h2>
          <p className="mute">{s.startedAt ? `Started ${when(s.startedAt)} UTC. ` : ''}Equity {eq === null ? 'waits for prices' : usd(eq)}. None of this counts for a season.</p>
          <Meter name="Volume that would count" value={volume} of={entry.minVolumeUsd} text={`${usdCompact(volume)} of ${usdCompact(entry.minVolumeUsd)}`} />
          <Meter name="Trades that would count" value={trades} of={entry.minEligibleTrades} text={`${trades} of ${entry.minEligibleTrades}`} />
          <Meter danger name="Worst day" value={s.worstDay} of={risk.maxDailyLoss} text={`${pct(s.worstDay, 1)}, out at ${pct(risk.maxDailyLoss, 0)}`} />
          <Meter danger name="Deepest fall from the top" value={s.worstDrawdown} of={risk.maxDrawdown} text={`${pct(s.worstDrawdown, 1)}, out at ${pct(risk.maxDrawdown, 0)}`} />
          <button className="btn" disabled={who !== 'ready'} onClick={again}>{sure ? 'Click again: this erases the run and its history' : 'Start over'}</button>
        </section>
        <section className="card">
          <h2>The rules</h2>
          <dl className="rules">
            <div><dt>Join</dt><dd>Deposit at least {usd(entry.minDepositUsd, 0)} into your own wallet. It stays yours and is never traded by the season.</dd></div>
            <div><dt>Start</dt><dd>Everyone gets the same {usd(startBalanceUsd, 0)} of practice money. No refills.</dd></div>
            <div><dt>To be ranked</dt><dd>{usdCompact(entry.minVolumeUsd)} of volume and at least {entry.minEligibleTrades} trades that count.</dd></div>
            <div><dt>You are out if</dt><dd>You lose {pct(risk.maxDailyLoss, 0)} in one UTC day, or fall {pct(risk.maxDrawdown, 0)} from your highest equity. Open positions are closed at once.</dd></div>
            <div><dt>Also out</dt><dd>More than one account per person, trading against yourself, teaming up to move the ranking, using a bug, or scripts that dodge the limits.</dd></div>
            <div><dt>Rewards</dt><dd>2% of supply is set aside for seasons. How it is split is not decided.</dd></div>
          </dl>
        </section>
      </div>
    </>
  )
}
