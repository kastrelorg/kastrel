import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Wallet' }

// No address appears on this page on purpose: the contract is not deployed, and anything that looks
// like a deposit address would sooner or later receive real money.
export default function Wallet() {
  return (
    <main className="page narrow">
      <header className="page-head"><h1>Wallet</h1><p>Deposits are not open yet. Do not send anything to an address that claims to be Kestrel.</p></header>
      <section className="card closed-sign">
        <h2>What has to happen first</h2>
        <ol className="steps">
          <li><b>The wallet contract is written, not deployed.</b> Its tests have not been run yet, and it needs an outside review before it holds money.</li>
          <li><b>Sign-in.</b> Your wallet belongs to your own key, so there has to be a way to connect it.</li>
          <li><b>Deployment on Elysium.</b> Only then will this page show an address, and you will be able to check it against the published source.</li>
        </ol>
      </section>
      <section className="card">
        <h2>How it is built to work</h2>
        <table className="data rights">
          <thead><tr><th>Action</th><th>You</th><th>Kestrel</th><th>The platform</th></tr></thead>
          <tbody>
            <tr><td>Withdraw</td><td className="up">Always</td><td className="down">Never</td><td className="down">Never</td></tr>
            <tr><td>Swap between tokens</td><td className="up">Yes</td><td className="amber">In pools you approve, up to a daily cap you set</td><td className="down">Never</td></tr>
            <tr><td>Stop Kestrel</td><td className="up">Any time</td><td className="down">No</td><td className="amber">Can pause every agent, cannot move funds</td></tr>
          </tbody>
        </table>
        <p className="mute">What Kestrel buys stays in the same wallet. There is no function in the contract that lets it send money out.</p>
      </section>
    </main>
  )
}
