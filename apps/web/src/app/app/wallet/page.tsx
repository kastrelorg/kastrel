import type { Metadata } from 'next'
import { FACTORY } from '@kastrel/chain'
import { WalletView } from '../../../components/WalletView.tsx'

export const metadata: Metadata = { title: 'Wallet' }

export default function Wallet() {
  return (
    <main className="page narrow">
      <header className="page-head"><h1>Wallet</h1><p>A wallet of your own on Robinhood Chain, that only you can empty.</p></header>
      {/* without a factory there is no address to show, and nothing here may look like one */}
      {FACTORY ? <WalletView /> : (
        <section className="card lit">
          <h2>Deposits open when the wallet goes live on Robinhood Chain</h2>
          <p className="mute">You will connect your own key, create your wallet in one transaction, and find its deposit address on this page and nowhere else.</p>
        </section>
      )}
      <section className="card">
        <h2>Who can do what</h2>
        <table className="data rights">
          <thead><tr><th>Action</th><th>You</th><th>Kastrel</th><th>The platform</th></tr></thead>
          <tbody>
            <tr><td>Withdraw</td><td className="up">Always</td><td className="down">Never</td><td className="down">Never</td></tr>
            <tr><td>Swap between tokens</td><td className="up">Yes</td><td className="caution">Can offer one, you sign it</td><td className="down">Never</td></tr>
            <tr><td>Stop Kastrel</td><td className="up">Any time</td><td className="down">No</td><td className="caution">Can pause every agent, cannot move funds</td></tr>
          </tbody>
        </table>
        <p className="mute">What you buy stays in the same wallet. Only your key can send anything out of it. <a className="go" href="/docs/wallet">How it is built</a></p>
      </section>
    </main>
  )
}
