import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages'

/** One place that makes the client, so the web app needs no SDK of its own. */
export const connect = (apiKey: string) => new Anthropic({ apiKey, maxRetries: 1, timeout: 110_000 })

/** USD per million tokens for MODEL. */
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }

export function costOf(u: BetaMessage['usage']): number {
  const fresh = u.input_tokens * PRICE.input + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite
  return (fresh + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + u.output_tokens * PRICE.output) / 1e6
}

/** How long the conversation is by now, in tokens. */
export const lengthOf = (u: BetaMessage['usage']): number =>
  u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + u.output_tokens

export type Trouble = 'gone' | 'off' | 'busy' | 'failed'

/** What a failed call means for the person waiting. The details belong in the server log only. */
export function troubleOf(e: unknown): Trouble {
  if (e instanceof Anthropic.APIUserAbortError) return 'gone'
  // a bad key, no credit, no access: trying again does not help
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.PaymentRequiredError) return 'off'
  if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) return 'busy'
  return 'failed'
}
