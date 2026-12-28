import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages'

/** One place that makes the client, so the web app needs no SDK of its own. */
export const connect = (apiKey: string) => new Anthropic({ apiKey, maxRetries: 1, timeout: 110_000 })

/** USD per million tokens for MODEL. */
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }

type Counts = Pick<BetaMessage['usage'], 'input_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens' | 'output_tokens'>

/** When a fallback model finished the answer, the first attempt is only in `iterations`. */
export function costOf(u: BetaMessage['usage']): number {
  const each: Counts[] = u.iterations?.length ? u.iterations : [u]
  return each.reduce((sum, x) => sum + x.input_tokens * PRICE.input + (x.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite
    + (x.cache_read_input_tokens ?? 0) * PRICE.cacheRead + x.output_tokens * PRICE.output, 0) / 1e6
}

/** A picture costs by its size on screen, not by its bytes. Claude scales anything larger down to this. */
const PICTURE_TOKENS = 4784

/** The most one call can cost: nothing cached, every token of the answer used. Three bytes of text to a token is on the high side. */
export const mostOf = (bytes: number, maxTokens: number, pictures = 0): number => ((bytes / 3 + pictures * PICTURE_TOKENS) * PRICE.cacheWrite + maxTokens * PRICE.output) / 1e6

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
