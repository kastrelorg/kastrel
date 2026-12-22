import { POOL_MANAGERS } from '../src/elysium.ts'
import { client } from './factory.ts'
import { run } from './evm.ts'

/*
 * Attacks on the wallet with the PoolManagers' real bytecode, read from Elysium now and run here in a
 * JavaScript EVM. Nothing is sent. Run it before every deployment, next to simulate.ts.
 */

const code = await Promise.all(POOL_MANAGERS.map(address => client.getCode({ address })))
run('AttackTest', Object.fromEntries(POOL_MANAGERS.map((at, i) => {
  if (!code[i]) throw new Error(`no code at ${at}`)
  return [at, code[i]]
})))
