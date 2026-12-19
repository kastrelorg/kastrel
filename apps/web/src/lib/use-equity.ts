import { useSyncExternalStore } from 'react'
import { account, equityNow } from './account.ts'
import { COINS, ctxs } from './live.ts'

const subscribe = (fn: () => void) => {
  const off = [account.subscribe(fn), ...COINS.map(c => ctxs[c].subscribe(fn))]
  return () => off.forEach(f => f())
}

/** Balance plus open positions at the live mark. Null while a price is missing. */
export const useEquity = () => useSyncExternalStore(subscribe, () => {
  const eq = equityNow()
  // whole cents, so a mark that moves nothing visible does not redraw anything
  return eq === null ? null : Math.round(eq * 100) / 100
}, () => null)
