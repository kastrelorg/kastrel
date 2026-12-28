import type { UserLimits } from '@kastrel/agent/policy'

/** What the browser and /api/agent say to each other. One request is one step of Claude. */

export const MAX_QUESTION = 600
/** a tool result longer than this is cut out: it would crowd out everything else */
export const MAX_RESULT = 60_000
/** and all results of one step together */
export const MAX_RESULTS = 150_000

/** a shared analysis: two pictures at most, in characters of base64, and the words around them */
export const MAX_PICTURES = 2
export const MAX_PICTURE = 900_000
export const MAX_WORDS = 2000

/** An analysis by somebody else that the user wants checked. */
export interface SharedIdea {
  from: 'picture' | 'tradingview' | 'x'
  link?: string
  /** the name on X, without @ */
  by?: string
  words?: string
  /** JPEG in base64 */
  pictures: string[]
}

/** What /api/post found. held: it has pictures, but X did not hand them over. */
export interface XPost { by?: string; words: string; pictures: string[]; held: boolean }

export interface ChatAnswer { id: string; output: unknown; failed?: boolean }

export interface ChatRequest {
  /** a new question, or the results Claude is waiting for */
  text?: string
  answers?: ChatAnswer[]
  /** starts a new conversation about it; text is then the question that comes with it, if any */
  idea?: SharedIdea
  /** the conversation so far, signed by the server */
  session?: string
  coin: string
  interval: string
  level: number
  /** what the user set; a page from before that was possible leaves it out */
  limits?: UserLimits
}

export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'progress'; text: string }
  | { type: 'client_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'notice'; message: string }
  | { type: 'error'; code: ChatTrouble }
  /** always last: full means the next question should start a new conversation */
  | { type: 'end'; session: string; waiting: boolean; full: boolean }

export type ChatTrouble = 'off' | 'busy' | 'failed' | 'budget' | 'your_budget' | 'too_many' | 'too_fast' | 'session' | 'bad_request'
