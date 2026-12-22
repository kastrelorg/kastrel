'use client'
import { useEffect, useState } from 'react'
import { formatUnits } from 'viem'
import { say } from '../lib/account.ts'
import { useSignal } from '../lib/signal.ts'
import { amountOf, connect, create, disconnect, discover, injected, me, most, moveFunds, refresh, searched, show, TOKENS, trouble, working, type Held, type Kind, type Me, type Token } from '../lib/wallet.ts'

const NAMES = Object.keys(TOKENS) as Token[]
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

export function WalletView() {
  const m = useSignal(me)
  const bad = useSignal(trouble)
  const busy = useSignal(working)
  useEffect(discover, [])
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void refresh() }, 15_000)
    return () => clearInterval(t)
  }, [])
  return (
    <section className="card lit wallet">
      {!m ? <Connect busy={!!busy} /> : <>
        <div className="wallet-who"><span className="mute">Connected as <b title={m.owner}>{short(m.owner)}</b></span><button className="mini" disabled={!!busy} onClick={disconnect}>Disconnect</button></div>
        {m.wallet ? <Ready m={m} wallet={m.wallet} busy={busy} /> : <Create m={m} busy={busy} />}
      </>}
      {!m && busy && <p className="loader">{busy}</p>}
      {bad && <p className="error" role="alert">{bad}</p>}
    </section>
  )
}

function Connect({ busy }: { busy: boolean }) {
  const list = useSignal(injected)
  const done = useSignal(searched)
  return (
    <>
      <h2>Connect the key that will own your wallet</h2>
      <p className="soft">Your Kastrel wallet is a contract of your own on Elysium. It listens to one key, the one you connect here. We never see that key and keep no copy.</p>
      {list.length > 0
        ? <div className="dialog-acts">{list.map((w, i) => <button key={w.id} className={`btn ${i ? '' : 'primary'}`} disabled={busy} onClick={() => void connect(w)}>Connect {w.name}</button>)}</div>
        : done && <p className="mute">No wallet found in this browser. Install MetaMask or Rabby, or open this page in the browser of your wallet app, then reload.</p>}
    </>
  )
}

function Create({ m, busy }: { m: Me; busy: string | null }) {
  return (
    <>
      <h2>Create your wallet</h2>
      <p className="soft">One transaction on Elysium puts your wallet on the chain. You pay only the network fee, in HYPE, and there is one wallet per key.</p>
      <p className="mute">This account has {show(m.outside.HYPE, 'HYPE')} HYPE on Elysium.</p>
      <div className="dialog-acts"><button className="btn primary" disabled={!!busy} onClick={() => void create(m).then(ok => ok && say('Your wallet is on the chain.', 'good'))}>{busy ?? 'Create my wallet'}</button></div>
    </>
  )
}

const Balances = ({ held }: { held: Held }) => <dl className="tiles in">{NAMES.map(t => <div key={t}><dt>{t}</dt><dd>{show(held[t], t)}</dd></div>)}</dl>

function Ready({ m, wallet, busy }: { m: Me; wallet: string; busy: string | null }) {
  const copy = () => navigator.clipboard.writeText(wallet).then(() => say('Address copied.', 'good'), e => {
    console.error(e)
    say('This browser does not let a page copy. Select the address by hand.', 'bad')
  })
  return (
    <>
      <h2>Your wallet</h2>
      <Balances held={m.inside} />
      <div className="wallet-address"><span className="mute">Deposit address, on Elysium only</span><code>{wallet}</code><button className="mini" onClick={() => void copy()}>Copy</button></div>
      <p className="mute">Send HYPE or USDC on the Elysium network. From another network it would not arrive. Balances refresh by themselves.</p>
      <Move m={m} busy={busy} />
      <p className="mute">Kastrel has no access to this wallet until you give it some, and even then it can only swap inside your limits.</p>
    </>
  )
}

function Move({ m, busy }: { m: Me; busy: string | null }) {
  const [kind, setKind] = useState<Kind>('deposit')
  const [token, setToken] = useState<Token>('USDC')
  const [text, setText] = useState('')
  const [why, setWhy] = useState('')
  const max = most(m, kind, token)
  const pick = (go: () => void) => { go(); setText(''); setWhy('') }

  async function submit() {
    const a = amountOf(text, token, max)
    if ('why' in a) return setWhy(a.why)
    setWhy('')
    if (await moveFunds(m, kind, token, a.amount)) {
      setText('')
      say(kind === 'deposit' ? `Deposited ${show(a.amount, token)} ${token}.` : `Withdrew ${show(a.amount, token)} ${token} to your own account.`, 'good')
    }
  }
  return (
    <form className="wallet-move" onSubmit={e => { e.preventDefault(); void submit() }}>
      <div className="seg" role="group" aria-label="Direction">{(['deposit', 'withdraw'] as const).map(k => <button key={k} type="button" aria-pressed={kind === k} onClick={() => pick(() => setKind(k))}>{k === 'deposit' ? 'Deposit' : 'Withdraw'}</button>)}</div>
      <div className="seg" role="group" aria-label="Token">{NAMES.map(t => <button key={t} type="button" aria-pressed={token === t} onClick={() => pick(() => setToken(t))}>{t}</button>)}</div>
      <label className="field"><span>Amount, {token}</span><input inputMode="decimal" value={text} placeholder="0" autoComplete="off" onChange={e => { setText(e.target.value); setWhy('') }} /></label>
      <button type="button" className="mini" disabled={max === 0n} title={kind === 'deposit' && token === 'HYPE' ? 'Everything apart from a little HYPE for fees' : undefined} onClick={() => setText(formatUnits(max, TOKENS[token].decimals))}>All, {show(max, token)}</button>
      <button className="btn primary" disabled={!!busy || !text.trim()}>{busy ?? (kind === 'deposit' ? 'Deposit' : `Withdraw to ${short(m.owner)}`)}</button>
      {why && <p className="error" role="alert">{why}</p>}
    </form>
  )
}
