import { createHmac, timingSafeEqual } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

/*
 * The conversation is kept by the browser, because a serverless function forgets it. It travels
 * signed, so nobody can hand us a history that Claude never wrote.
 */

const MAX_BYTES = 4_000_000
const LIVES_MS = 3 * 3_600_000

const keyOf = (secret: string) => createHmac('sha256', secret).update('kastrel chat session v1').digest()
const sign = (body: string, secret: string) => createHmac('sha256', keyOf(secret)).update(body).digest()

export function seal(value: unknown, secret: string, now = Date.now()): string {
  const body = gzipSync(JSON.stringify({ at: now, value })).toString('base64url')
  return `${body}.${sign(body, secret).toString('base64url')}`
}

/** Null when it is not ours, was changed, or is too old. */
export function unseal<T>(sealed: string, secret: string, now = Date.now()): T | null {
  const [body, mac, more] = sealed.split('.')
  if (!body || !mac || more !== undefined) return null
  const given = Buffer.from(mac, 'base64url')
  const right = sign(body, secret)
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null
  const { at, value } = JSON.parse(gunzipSync(Buffer.from(body, 'base64url'), { maxOutputLength: MAX_BYTES }).toString()) as { at: number; value: T }
  return now - at > LIVES_MS ? null : value
}
