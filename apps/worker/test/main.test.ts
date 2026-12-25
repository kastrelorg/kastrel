import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url))
/** Starts the real worker with only these settings. It has to refuse before it opens a connection. */
const start = (settings: Record<string, string>) => {
  const env = { ...process.env, ...settings }
  if (!('WORKER_STORE' in settings)) delete env.WORKER_STORE
  if (!('NODE_ENV' in settings)) delete env.NODE_ENV
  return spawnSync(process.execPath, [main], { env, encoding: 'utf8', timeout: 20_000 })
}

test('the worker does not keep state in memory unless it is told to', () => {
  const r = start({})
  assert.equal(r.status, 1)
  assert.match(r.stderr, /WORKER_STORE=memory/)
})

test('in production it refuses even then', () => {
  const r = start({ WORKER_STORE: 'memory', NODE_ENV: 'production' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /in production/)
})
