'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { find, type Section } from '../../docs/search.ts'

/** Searches the text of every page in the browser. The text is loaded the first time it is needed. */
export function DocsSearch() {
  const router = useRouter()
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const loading = useRef(false)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [data, setData] = useState<Section[] | 'failed' | null>(null)
  const hits = useMemo(() => (Array.isArray(data) ? find(data, q) : []), [data, q])

  async function load() {
    if (loading.current || Array.isArray(data)) return
    loading.current = true
    try {
      const r = await fetch('/docs/search.json')
      if (!r.ok) throw new Error(`docs search ${r.status}`)
      setData(await r.json() as Section[])
    } catch (e) {
      console.error(e)
      setData('failed')
    } finally {
      loading.current = false
    }
  }

  useEffect(() => {
    const slash = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest('input, textarea')) return
      e.preventDefault()
      input.current?.focus()
    }
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('keydown', slash)
    addEventListener('pointerdown', away)
    return () => {
      removeEventListener('keydown', slash)
      removeEventListener('pointerdown', away)
    }
  }, [])

  function done() {
    setOpen(false)
    setQ('')
    input.current?.blur()
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return done()
    if (!hits.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setAt((at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      router.push(hits[at].href)
      done()
    }
  }

  const show = open && q.trim() !== ''
  return (
    <div className="docs-search" ref={box}>
      <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="4.6" /><path d="M11.6 11.6L15 15" /></svg>
      <input ref={input} value={q} placeholder="Search" aria-label="Search the docs" autoComplete="off" spellCheck={false} role="combobox" aria-expanded={show} aria-controls="docs-hits" aria-activedescendant={show && hits.length ? `hit-${at}` : undefined}
        onFocus={() => { setOpen(true); void load() }} onChange={e => { setQ(e.target.value); setAt(0); setOpen(true) }} onKeyDown={onKey} />
      <kbd>/</kbd>
      {show && (
        <div className="hits" id="docs-hits" role="listbox" aria-label="Results">
          {hits.map((h, i) => (
            <Link key={h.href} id={`hit-${i}`} href={h.href} role="option" aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={done}>
              <b>{h.heading || h.page}</b>{h.heading && <small>{h.page}</small>}
              {(h.match || h.before || h.after) && <span>{h.before}<mark>{h.match}</mark>{h.after}</span>}
            </Link>
          ))}
          {!hits.length && (data === 'failed'
            ? <p>The search did not load. <button onClick={() => void load()}>Try again</button></p>
            : <p>{data === null ? 'Loading' : `Nothing about "${q.trim()}". Try one word, such as fee or stop.`}</p>)}
        </div>
      )}
    </div>
  )
}
