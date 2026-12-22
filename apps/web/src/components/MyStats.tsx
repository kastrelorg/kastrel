'use client'
import { account } from '../lib/account.ts'
import { coinOf, duration, num, pct, signedPct, signedUsd, usd, usdCompact, when } from '../lib/format.ts'
import { myStats, type Slice } from '../lib/my-stats.ts'
import { useSignal } from '../lib/signal.ts'
import { DayCalendar } from './DayCalendar.tsx'
import { SplitBar } from './SplitBar.tsx'

const won = (s: Slice) => (s.trades ? pct(s.wins / s.trades, 0) : 'None')
const Net = ({ x }: { x: number }) => <span className={x >= 0 ? 'up' : 'down'}>{signedUsd(x)}</span>

function SliceRow({ name, s }: { name: string; s: Slice }) {
  if (!s.trades) return <tr><td>{name}</td><td>0</td><td colSpan={4} className="mute">No trades</td></tr>
  return (
    <tr>
      <td>{name}</td><td>{s.trades}</td><td>{won(s)}</td><td><Net x={s.net} /></td>
      <td className={s.roe >= 0 ? 'up' : 'down'}>{signedPct(s.roe, 1)}</td><td>{duration(s.held)}</td>
    </tr>
  )
}

const head = <thead><tr><th /><th>Trades</th><th>Won</th><th>Net</th><th>Average return on margin</th><th>Average time held</th></tr></thead>

/** How the practice trading in this browser adds up. */
export function MyStats() {
  const history = useSignal(account).history
  if (!history.length) return <section className="card empty-card"><p>Your numbers appear here after your first closed trade. Trades on the practice account are kept in this browser.</p></section>
  const s = myStats(history)
  return (
    <>
      <dl className="tiles">
        <div><dt>Volume</dt><dd>{usdCompact(s.all.volume)} <span className="mute">opens and closes</span></dd></div>
        <div><dt>Trades</dt><dd>{s.all.trades} <span className="mute">{s.long.trades} long, {s.short.trades} short</span></dd></div>
        <div><dt>Won</dt><dd>{won(s.all)} <span className="mute">of {s.all.trades}</span></dd></div>
        <div><dt>Net</dt><dd className={s.all.net >= 0 ? 'up' : 'down'}>{signedUsd(s.all.net)}</dd></div>
      </dl>
      <DayCalendar history={history} />
      <div className="split">
        <section className="card">
          <h2>Long or short</h2>
          <p className="mute">Your volume on each side.</p>
          <SplitBar long={s.long.volume} short={s.short.volume} tall />
          <div className="scroll-x"><table className="data mini-table">{head}<tbody><SliceRow name="Long" s={s.long} /><SliceRow name="Short" s={s.short} /></tbody></table></div>
        </section>
        <section className="card">
          <h2>Who opened it</h2>
          <p className="mute">Trades you opened, and trades the agent opened for you.</p>
          <div className="scroll-x"><table className="data mini-table">{head}<tbody><SliceRow name="You" s={s.user} /><SliceRow name="The agent" s={s.agent} /></tbody></table></div>
        </section>
      </div>
      <section className="card flush">
        <div className="card-bar"><h2>By market</h2></div>
        <div className="scroll-x">
          <table className="data">
            <thead><tr><th>Market</th><th>Trades</th><th>Volume</th><th>Won</th><th>Net</th><th>Average return on margin</th><th>Average time held</th></tr></thead>
            <tbody>{s.markets.map(x => (
              <tr key={x.market}><td><b>{coinOf(x.market)}</b></td><td>{x.trades}</td><td>{usdCompact(x.volume)}</td><td>{won(x)}</td><td><Net x={x.net} /></td>
                <td className={x.roe >= 0 ? 'up' : 'down'}>{signedPct(x.roe, 1)}</td><td>{duration(x.held)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <h2>The rest</h2>
        <dl className="rules">
          <div><dt>Average win</dt><dd>{s.avgWin === null ? 'No win yet' : <Net x={s.avgWin} />}</dd></div>
          <div><dt>Average loss</dt><dd>{s.avgLoss === null ? 'No loss yet' : <Net x={s.avgLoss} />}</dd></div>
          <div><dt>Profit factor</dt><dd>{s.profitFactor === null ? 'No loss yet, so there is nothing to divide by' : `${usd(s.profitFactor)} won for every $1 lost`}</dd></div>
          <div><dt>Leverage</dt><dd>{num(s.leverage, 1)}x on average, weighted by margin</dd></div>
          <div><dt>Fees and funding</dt><dd>{usd(s.costs)} paid</dd></div>
          {s.best && <div><dt>Best trade</dt><dd><Net x={s.best.net} /> on {coinOf(s.best.market)} {s.best.side}, closed {when(s.best.closedAt)} UTC</dd></div>}
          {s.worst && s.worst.net < 0 && <div><dt>Worst trade</dt><dd><Net x={s.worst.net} /> on {coinOf(s.worst.market)} {s.worst.side}, closed {when(s.worst.closedAt)} UTC</dd></div>}
        </dl>
      </section>
      <p className="fine wide">Practice money, kept in this browser. Volume counts opening and closing, the way a season measures it.</p>
    </>
  )
}
