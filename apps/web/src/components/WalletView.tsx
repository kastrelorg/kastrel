'use client'
import { useEffect, useState } from 'react'
import { formatUnits } from 'viem'
import { ROBINHOOD } from '@kastrel/chain'
import { say } from '../lib/account.ts'
import { usd, when } from '../lib/format.ts'
import { ctxs } from '../lib/live.ts'
import { useSignal } from '../lib/signal.ts'
import {
  activity, amountOf, buys, connect, create, disconnect, discover, injected, me, most, moveFunds, plainly, quote, refresh, searched, show, swap, tooDear, TOKENS, trouble, whole, working,
  type Entry, type Held, type Kind, type Me, type Quote, type Token,
} from '../lib/wallet.ts'

const NAMES = Object.keys(TOKENS) as Token[]
const KINDS: [Kind, string][] = [['deposit', 'Deposit'], ['swap', 'Swap'], ['withdraw', 'Withdraw']]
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
      <p className="soft">Your Kastrel wallet is a contract of your own on Robinhood Chain. It listens to one key, the one you connect here. We never see that key and keep no copy.</p>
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
      <p className="soft">One transaction on Robinhood Chain puts your wallet there. You pay only the network fee, in ETH, and there is one wallet per key.</p>
      <p className="mute">This account has {show(m.outside.ETH, 'ETH')} ETH on Robinhood Chain.</p>
      <div className="dialog-acts"><button className="btn primary" disabled={!!busy} onClick={() => void create(m).then(ok => ok && say('Your wallet is on the chain.', 'good'))}>{busy ?? 'Create my wallet'}</button></div>
    </>
  )
}

function Balances({ held }: { held: Held }) {
  const eth = useSignal(ctxs.ETH)?.mid
  return (
    <dl className="tiles in">
      {NAMES.map(t => <div key={t}><dt>{t}</dt><dd>{show(held[t], t)}</dd></div>)}
      <div><dt>Worth</dt><dd>{eth ? usd(whole(held.ETH, 'ETH') * eth + whole(held.USDG, 'USDG')) : <span className="mute">waits for a price</span>}</dd></div>
    </dl>
  )
}

function Ready({ m, wallet, busy }: { m: Me; wallet: NonNullable<Me['wallet']>; busy: string | null }) {
  const [kind, setKind] = useState<Kind>('deposit')
  const copy = () => navigator.clipboard.writeText(wallet).then(() => say('Address copied.', 'good'), e => {
    console.error(e)
    say('This browser does not let a page copy. Select the address by hand.', 'bad')
  })
  return (
    <>
      <h2>Your wallet</h2>
      <Balances held={m.inside} />
      <div className="wallet-address"><span className="mute">Deposit address, on Robinhood Chain only</span><code>{wallet}</code><button className="mini" onClick={() => void copy()}>Copy</button></div>
      <p className="mute">Send ETH or USDG on Robinhood Chain. From another network it would not arrive. Balances refresh by themselves.</p>
      <div className="seg" role="group" aria-label="What to do">{KINDS.map(([k, name]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{name}</button>)}</div>
      {kind === 'swap' ? <Swap m={m} busy={busy} /> : <Move key={kind} kind={kind} m={m} busy={busy} />}
      <p className="mute">Kastrel holds no key to this wallet. It can offer a swap in the chat, and nothing happens until you sign it.</p>
      <Activity wallet={wallet} moved={`${m.inside.ETH}-${m.inside.USDG}`} />
    </>
  )
}

function Amount({ kind, token, setToken, text, setText, max }: { kind: Kind; token: Token; setToken(t: Token): void; text: string; setText(s: string): void; max: bigint }) {
  return (
    <>
      <div className="seg" role="group" aria-label={kind === 'swap' ? 'Sell' : 'Token'}>{NAMES.map(t => <button key={t} type="button" aria-pressed={token === t} onClick={() => { setToken(t); setText('') }}>{kind === 'swap' ? `Sell ${t}` : t}</button>)}</div>
      <label className="field"><span>Amount, {token}</span><input inputMode="decimal" value={text} placeholder="0" autoComplete="off" onChange={e => setText(e.target.value)} /></label>
      <button type="button" className="mini" disabled={max === 0n} title={kind === 'deposit' && token === 'ETH' ? 'Everything apart from a little ETH for fees' : undefined} onClick={() => setText(formatUnits(max, TOKENS[token].decimals))}>All, {show(max, token)}</button>
    </>
  )
}

function Swap({ m, busy }: { m: Me; busy: string | null }) {
  const [sell, setSell] = useState<Token>('ETH')
  const [text, setText] = useState('')
  const [q, setQ] = useState<Quote | null>(null)
  const [failed, setFailed] = useState('')
  const max = most(m, 'swap', sell)
  const typed = text.trim() ? amountOf(text, sell, max) : null
  const amount = typed && 'amount' in typed ? typed.amount : null
  const idle = !busy

  // asked again while the user reads, so the numbers they sign are fresh
  useEffect(() => {
    setQ(null)
    setFailed('')
    if (amount === null || !idle) return
    let here = true
    const ask = () => quote(m, sell, amount).then(x => { if (here) { setQ(x); setFailed('') } }, e => { if (here) { console.error(e); setQ(null); setFailed(plainly(e)) } })
    const first = setTimeout(ask, 350)
    const again = setInterval(ask, 10_000)
    return () => {
      here = false
      clearTimeout(first)
      clearInterval(again)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, sell, m.owner, idle])

  const buy = buys(sell)
  const why = typed && 'why' in typed ? typed.why : failed || (q && tooDear(q.cost))
  async function submit() {
    if (!q || why) return
    const r = await swap(m, q)
    if (!('got' in r)) return
    setText('')
    say(`Swapped ${show(q.amount, sell)} ${sell} for ${show(r.got, buy)} ${buy}.`, 'good')
  }
  return (
    <form className="wallet-move" onSubmit={e => { e.preventDefault(); void submit() }}>
      <Amount kind="swap" token={sell} setToken={setSell} text={text} setText={setText} max={max} />
      <button className="btn primary" disabled={!!busy || !q || !!why}>{busy ?? (amount === null ? `Swap for ${buy}` : !q && !why ? 'Getting a price' : `Swap ${show(amount, sell)} ${sell} for ${buy}`)}</button>
      {q && <dl className="quote">
        <div><dt>You get about</dt><dd>{show(q.gets, buy)} {buy}</dd></div>
        <div><dt>At least</dt><dd>{show(q.atLeast, buy)} {buy}</dd></div>
        <div><dt>Cost against Hyperliquid</dt><dd>{(q.cost * 100).toFixed(2)}%</dd></div>
      </dl>}
      {why && <p className="error" role="alert">{why}</p>}
    </form>
  )
}

const TELL: Record<Kind, (e: Entry) => string> = {
  deposit: e => `Deposited ${show(e.amount, e.token)} ${e.token}`,
  withdraw: e => `Withdrew ${show(e.amount, e.token)} ${e.token}`,
  swap: e => `Swapped ${show(e.amount, e.token)} ${e.token} for ${show(e.got ?? 0n, buys(e.token))} ${buys(e.token)}`,
}

/** `moved` changes with the balances, and that is when there is something new to read. */
function Activity({ wallet, moved }: { wallet: NonNullable<Me['wallet']>; moved: string }) {
  const [list, setList] = useState<Entry[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let here = true
    activity(wallet).then(x => { if (here) { setList(x); setFailed(false) } }, e => { console.error(e); if (here) setFailed(true) })
    return () => { here = false }
  }, [wallet, moved])
  return (
    <div className="wallet-log">
      <h3>Activity</h3>
      {failed && <p className="mute elsewhere">This list could not be read in full right now. <a href={`${ROBINHOOD.blockExplorers.default.url}/address/${wallet}`} target="_blank" rel="noopener noreferrer">See everything on Blockscout</a>.</p>}
      {list?.length === 0 && !failed && <p className="mute">Nothing yet.</p>}
      {!!list?.length && <ul>{list.map(e => <li key={e.id}><span>{TELL[e.kind](e)}</span><a className="mute" href={`${ROBINHOOD.blockExplorers.default.url}/tx/${e.tx}`} target="_blank" rel="noopener noreferrer">{when(e.at)} UTC</a></li>)}</ul>}
    </div>
  )
}

function Move({ kind, m, busy }: { kind: 'deposit' | 'withdraw'; m: Me; busy: string | null }) {
  const [token, setToken] = useState<Token>('USDG')
  const [text, setText] = useState('')
  const [why, setWhy] = useState('')
  const max = most(m, kind, token)
  const read = amountOf(text, token, max)
  // the amount as it was understood, so a misread comma shows before anything is signed
  const what = 'amount' in read ? ` ${show(read.amount, token)} ${token}` : ''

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
      <Amount kind={kind} token={token} setToken={setToken} text={text} setText={s => { setText(s); setWhy('') }} max={max} />
      <button className="btn primary" disabled={!!busy || !text.trim()}>{busy ?? (kind === 'deposit' ? `Deposit${what}` : `Withdraw${what} to ${short(m.owner)}`)}</button>
      {why && <p className="error" role="alert">{why}</p>}
    </form>
  )
}
