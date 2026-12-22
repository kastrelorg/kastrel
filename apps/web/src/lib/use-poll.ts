import { useCallback, useEffect, useRef, useState } from 'react'

export interface Polled<T> {
  data: T | null
  /** when data last arrived */
  at: number
  /** the last attempt failed; data, if any, is from before it */
  failed: boolean
}

/**
 * Loads now, then again every `everyMs` while the tab is visible. A failed load keeps what was there
 * and says so, instead of blanking the page.
 */
export function usePoll<T>(load: () => Promise<T>, everyMs: number): Polled<T> & { retry(): void } {
  const [state, setState] = useState<Polled<T>>({ data: null, at: 0, failed: false })
  const busy = useRef(false)
  const lastAt = useRef(0)
  const alive = useRef(true)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const tick = useCallback(async () => {
    clearTimeout(timer.current)
    if (busy.current || !alive.current) return
    if (!document.hidden) {
      busy.current = true
      try {
        const data = await load()
        lastAt.current = Date.now()
        if (alive.current) setState({ data, at: lastAt.current, failed: false })
      } catch (e) {
        console.error(e)
        if (alive.current) setState(s => ({ ...s, failed: true }))
      } finally {
        busy.current = false
      }
    }
    if (alive.current) timer.current = setTimeout(() => void tick(), everyMs)
  }, [load, everyMs])

  useEffect(() => {
    alive.current = true
    // back on the tab: load at once if the last load is older than one round
    const wake = () => void (!document.hidden && Date.now() - lastAt.current >= everyMs && tick())
    document.addEventListener('visibilitychange', wake)
    void tick()
    return () => {
      alive.current = false
      clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [tick, everyMs])

  return { ...state, retry: () => void tick() }
}
