import { access } from './account.ts'
import { answer, helpOpen, limits, row, stopRun } from './agent.ts'
import { commandOf, understand } from './chat.ts'
import { askWithLink } from './idea.ts'
import { sourceOf } from './idea-link.ts'

/*
 * Where a typed line goes. Plain commands such as "show RSI" are done by rule: at once, and for free.
 * Claude answers everything else. When it cannot, the rules take what they understand.
 */

const words = (s: string) => s.split(/\s+/).length

export async function ask(line: string) {
  const text = line.trim()
  if (!text) return
  const command = commandOf(text)
  if (command?.kind === 'help') return helpOpen.set(true)
  helpOpen.set(false)
  const link = sourceOf(text)
  if (link && link.found.from !== 'unusable') return askWithLink(link.found.link, link.rest)
  // a new line replaces whatever was still going on, an open order card included
  stopRun()
  row('user', text)
  if (limits.get().killSwitch) return void row('stop', 'I am stopped. Turn me back on first.')
  if (access.get() === 'other-tab') return void row('say', 'Trading is open in another tab, so I only work there.')
  if (command) return answer(command)

  // loaded on the first question: most visits never ask one
  const { chat, SORRY } = await import('./claude.ts')
  const trouble = await chat(text)
  if (trouble === null) return
  const sorry = SORRY[trouble] ?? 'I cannot reach Claude right now.'
  const i = understand(text)
  // a coin named in a long sentence is not a wish to open its chart
  if (i.kind === 'unknown' || (i.kind === 'go' && words(text) > 4)) return void row('say', `${sorry} Until then I know this chart, the news, your account, and the words traders use. Open Help to see what to ask.`)
  row('act', `${sorry} This is what I know without it.`)
  answer(i)
}
