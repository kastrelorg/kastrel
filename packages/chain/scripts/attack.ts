import { POOL_MANAGER } from '../src/robinhood.ts'
import { client } from './factory.ts'
import { run } from './evm.ts'

/*
 * Attacks on the wallet with the PoolManager's real bytecode, read from Robinhood Chain now and run
 * here in a JavaScript EVM. Nothing is sent. Run it before every deployment, next to simulate.ts.
 */

const code = await client.getCode({ address: POOL_MANAGER })
if (!code) throw new Error(`no code at ${POOL_MANAGER}`)
run('AttackTest', { [POOL_MANAGER]: code })
