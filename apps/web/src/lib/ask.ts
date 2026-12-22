import { access } from './account.ts'
import { answer, helpOpen, limits, row, stopRun } from './agent.ts'
import { understand } from './chat.ts'

/*
 * Where a typed line goes. Claude answers questions. Plain commands such as "show RSI" are done by
 * rule: at once, and for free. When Claude cannot answer, the rules take what they understand.
 */

const COMMANDS = ['help', 'clear', 'indicator']
const words = (s: string) => s.split(/\s+/).length

export async function ask(line: string) {
  const text = line.trim()
  if (!text) return
  const i = understand(text)
  if (i.kind === 'help' && words(text) <= 3) return helpOpen.set(true)
  helpOpen.set(false)
  // a new line replaces whatever was still going on, an open order card included
  stopRun()
  row('user', text)
  if (limits.get().killSwitch) return void row('stop', 'I am stopped. Turn me back on first.')
  if (access.get() === 'other-tab') return void row('say', 'Trading is open in another tab, so I only work there.')
  if (COMMANDS.includes(i.kind) && words(text) <= 4) return answer(i)

  // loaded on the first question: most visits never ask one
  const { chat, SORRY } = await import('./claude.ts')
  const trouble = await chat(text)
  if (trouble === null) return
  const sorry = SORRY[trouble] ?? 'I cannot reach Claude right now.'
  // a coin named in a long sentence is not a wish to open its chart
  if (i.kind === 'unknown' || (i.kind === 'go' && words(text) > 4)) return void row('say', `${sorry} Until then I know this chart, the news, your account, and the words traders use. Open Help to see what to ask.`)
  row('act', `${sorry} This is what I know without it.`)
  answer(i)
}
