'use client'
import { useEffect } from 'react'
import { access, behind, startAccount, toast } from '../lib/account.ts'
import { loadLimits, row } from '../lib/agent.ts'
import { lineOf, startAlerts } from '../lib/alerts.ts'
import { link, loadCalendar, startLive } from '../lib/live.ts'
import { boardError, loadBoard } from '../lib/marks.ts'
import { useSignal } from '../lib/signal.ts'
import { loadView } from '../lib/view.ts'

let booted = false
export function boot() {
  if (booted) return
  booted = true
  loadView()
  loadBoard()
  loadLimits()
  startLive()
  startAccount()
  startAlerts(a => row('say', `Your alert rang: ${lineOf(a)}.`))
  void loadCalendar()
}

/** Starts the live parts once per page load and shows what went wrong, if anything did. */
export function Boot() {
  useEffect(boot, [])
  const t = useSignal(toast)
  const who = useSignal(access)
  const late = useSignal(behind)
  const net = useSignal(link)
  const lost = useSignal(boardError)

  useEffect(() => {
    if (!t) return
    const timer = setTimeout(() => toast.get()?.id === t.id && toast.set(null), 5000)
    return () => clearTimeout(timer)
  }, [t])

  const notice = who === 'other-tab' ? 'Trading is open in another tab. This one only shows prices.'
    : net === 'down' ? 'The price feed stopped. Reconnecting; orders wait until prices are back.'
    : who === 'ready' && late.length ? `Still catching up on ${late.join(', ')}. Those markets trade again once the missed candles load.`
    : lost

  return (
    <>
      {notice && <div className="notice" role="status">{notice}</div>}
      <div className="toasts" aria-live="polite">
        {t && <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>}
      </div>
    </>
  )
}
