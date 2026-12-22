'use client'
import { useEffect, useRef, useState } from 'react'
import { say } from '../lib/account.ts'
import { captionOf, drawCard, H, sharing, W } from '../lib/share-card.ts'
import { useSignal } from '../lib/signal.ts'
import { Icon } from './icons.tsx'

const blobOf = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('empty picture'))), 'image/png'))

/** Shows the picture before anyone else sees it, and lets the user take the dollar amount off. */
export function ShareDialog() {
  const t = useSignal(sharing)
  const box = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [money, setMoney] = useState(true)

  useEffect(() => {
    if (t && !box.current?.open) box.current?.showModal()
    if (!t && box.current?.open) box.current.close()
  }, [t])
  useEffect(() => {
    if (!t) return
    const draw = () => { if (canvas.current) drawCard(canvas.current, t, money) }
    draw()
    // the first draw can come before the font has loaded
    void document.fonts.ready.then(draw)
  }, [t, money])

  async function copy() {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobOf(canvas.current!) })])
      say('Picture copied. Paste it into your post.', 'good')
    } catch (e) {
      console.error(e)
      say('This browser does not let a page copy pictures. Save it instead.', 'bad')
    }
  }
  async function save() {
    const url = URL.createObjectURL(await blobOf(canvas.current!))
    const a = document.createElement('a')
    a.href = url
    a.download = `kastrel-${t!.market.toLowerCase()}.png`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <dialog ref={box} className="dialog share-dialog" aria-label="Share this trade" onClose={() => sharing.set(null)} onClick={e => { if (e.target === box.current) sharing.set(null) }}>
      {t && (
        <div className="dialog-in">
          <header><h2>Share this trade</h2><button aria-label="Close" onClick={() => sharing.set(null)}>{Icon.close}</button></header>
          <canvas ref={canvas} width={W} height={H} role="img" aria-label={captionOf(t)} />
          <label className="check"><input type="checkbox" checked={money} onChange={e => setMoney(e.target.checked)} />Show the dollar amount</label>
          <div className="dialog-acts">
            <button className="btn primary" onClick={() => void copy()}>Copy picture</button>
            <button className="btn" onClick={() => void save()}>Save picture</button>
            <a className="btn" target="_blank" rel="noopener noreferrer" href={`https://x.com/intent/post?${new URLSearchParams({ text: captionOf(t), url: 'https://kastrel.org' })}`}>Write a post on X</a>
          </div>
          <p className="fine">X does not take a picture from a link. Copy it first, then paste it into the post.</p>
        </div>
      )}
    </dialog>
  )
}
