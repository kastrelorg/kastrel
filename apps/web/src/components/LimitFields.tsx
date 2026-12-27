'use client'
import { useState } from 'react'
import { DEFAULT_LIMITS, inRange, LIMIT_NAMES, LIMIT_RANGE, type UserLimits } from '@kastrel/agent/policy'
import { limits, setLimits } from '../lib/agent.ts'
import { decimal } from '../lib/amount.ts'
import { num } from '../lib/format.ts'
import { useSignal } from '../lib/signal.ts'

const NAMES: Record<keyof UserLimits, string> = {
  maxLeverage: 'Leverage, x',
  maxMarginPerTrade: 'Margin a trade, $',
  maxOpenPositions: 'Open positions',
  dailyLossStop: 'Loss in a day, $',
}

/** The numbers Kastrel has to stay inside. What we suggest is the starting value, and stays in sight. */
export function LimitFields() {
  const l = useSignal(limits)
  // only while a field is being typed in: a half-typed number is not a limit yet
  const [typing, setTyping] = useState<Partial<Record<keyof UserLimits, string>>>({})
  const [wrong, setWrong] = useState('')
  const own = LIMIT_NAMES.some(k => l[k] !== DEFAULT_LIMITS[k])

  function keep(k: keyof UserLimits) {
    const text = typing[k]
    if (text === undefined) return
    setTyping(({ [k]: _, ...rest }) => rest)
    const x = Number(decimal(text) ?? NaN)
    if (!inRange(k, x)) return setWrong(`${NAMES[k].split(',')[0]} takes a whole number from ${num(LIMIT_RANGE[k][0], 0)} to ${num(LIMIT_RANGE[k][1], 0)}. It stays at ${num(l[k], 0)}.`)
    setWrong('')
    setLimits({ [k]: x })
  }

  return (
    <>
      <div className="fields">
        {LIMIT_NAMES.map(k => (
          <label className="field" key={k}><span>{NAMES[k]}</span>
            <input inputMode="numeric" value={typing[k] ?? l[k]} onChange={e => setTyping({ ...typing, [k]: e.target.value })} onBlur={() => keep(k)} onKeyDown={e => { if (e.key === 'Enter') keep(k) }} />
            <small>We suggest {num(DEFAULT_LIMITS[k], 0)}</small></label>
        ))}
      </div>
      {wrong && <p className="error" role="alert">{wrong}</p>}
      <p className="fine">The most Kastrel may use, and the loss after which it stops for the day. They hold Kastrel, not you: on any order it suggests, you can still change the size, the leverage and the stop before you approve.
        {own && <button onClick={() => { setWrong(''); setTyping({}); setLimits(Object.fromEntries(LIMIT_NAMES.map(k => [k, DEFAULT_LIMITS[k]]))) }}>Use what we suggest</button>}</p>
    </>
  )
}
