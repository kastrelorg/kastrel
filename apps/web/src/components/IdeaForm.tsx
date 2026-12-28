'use client'
import { useEffect, useRef, useState } from 'react'
import { MAX_PICTURES, MAX_QUESTION } from '../lib/chat-wire.ts'
import { addFiles, checkDraft, closeDraft, draft, dropPicture, isReady, labelOf, useLink, type Draft } from '../lib/idea.ts'
import { useSignal } from '../lib/signal.ts'
import { Icon } from './icons.tsx'

/** Hand Kastrel an analysis by somebody else: a picture, or a link to one. */
export function IdeaForm({ stopped }: { stopped: boolean }) {
  const d = useSignal(draft)
  return d && <Form d={d} stopped={stopped} />
}

function Form({ d, stopped }: { d: Draft; stopped: boolean }) {
  const [link, setLink] = useState(d.link)
  const [seen, setSeen] = useState(d.link)
  if (seen !== d.link) {
    setSeen(d.link)
    setLink(d.link)
  }
  const file = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  // on a phone the form opens under the fold. In braces: newer browsers return a promise here, and React would call it.
  useEffect(() => { form.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [])
  const open = (text: string) => { if (text.trim() !== d.link) void useLink(text.trim()) }
  const room = d.pictures.length < MAX_PICTURES
  return (
    <form ref={form} className="idea" aria-label="Check a shared analysis" onSubmit={e => { e.preventDefault(); void checkDraft() }}>
      <header><b>Check a shared analysis</b><button type="button" className="icon-btn" aria-label="Close" onClick={closeDraft}>{Icon.close}</button></header>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e => { void addFiles(e.target.files ?? []); e.target.value = '' }} />
      {d.pictures.length > 0 && (
        <ul className="shots">
          {d.pictures.map((p, i) => <li key={p.slice(-40)}><img src={p} alt={`Picture ${i + 1} to check`} /><button type="button" aria-label="Remove this picture" onClick={() => dropPicture(i)}>{Icon.close}</button></li>)}
        </ul>
      )}
      {!d.pictures.length && <button type="button" className="drop" onClick={() => file.current?.click()}>{Icon.picture}<span><b>Choose a chart picture</b><small>or drop it here, or paste it</small></span></button>}
      <input
        className="link-in" type="url" inputMode="url" value={link} placeholder="Or a TradingView or X link" aria-label="Link to a TradingView idea or a post on X" autoComplete="off" spellCheck={false}
        onChange={e => setLink(e.target.value)} onBlur={() => open(link)}
        onPaste={e => { const text = e.clipboardData.getData('text'); if (text && !link) { e.preventDefault(); setLink(text); open(text) } }}
        onKeyDown={e => { if (e.key === 'Enter' && link.trim() !== d.link) { e.preventDefault(); open(link) } }}
      />
      {d.loading && <p className="row doing">{d.source ? 'Opening the link' : 'Opening the picture'}</p>}
      {d.source && !d.loading && !d.problem && <p className="src"><b>{labelOf(d)}</b>{d.words && <span>{d.words}</span>}</p>}
      {d.hint && <p className="hint">{d.hint}{room && <button type="button" onClick={() => file.current?.click()}>Choose a file</button>}</p>}
      {d.problem && <p className="error" role="alert">{d.problem}</p>}
      <input className="link-in" value={d.question} maxLength={MAX_QUESTION} placeholder="Your question, if you have one" aria-label="Your question about it" autoComplete="off" onChange={e => draft.update(x => x && { ...x, question: e.target.value })} />
      <button className="btn primary" disabled={stopped || !isReady(d)}>Check it</button>
    </form>
  )
}
