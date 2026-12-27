import type { Address, Hash } from 'viem'
import deployed from '../deployments/robinhood.json' with { type: 'json' }
import { ROBINHOOD } from '../src/robinhood.ts'
import { build } from './solidity.ts'

/*
 * Hands the source to Sourcify, which compiles it again and compares it with the code on the chain, so
 * nobody has to take our word for what runs there. Explorers read its answers too. Sends no transaction.
 *
 *   node scripts/sourcify.ts                      the factory
 *   node scripts/sourcify.ts 0x<wallet> 0x<tx>    a wallet, and the transaction that created it
 */

const API = 'https://sourcify.dev/server/v2'
const [wallet, tx] = process.argv.slice(2) as [Address?, Hash?]
if (wallet && !tx) throw new Error('A wallet needs the transaction that created it too.')
const address = wallet ?? deployed.factory
const name = wallet ? 'KastrelWallet' : 'KastrelWalletFactory'

const { input, solc } = build({ tests: false })
const known = async () => {
  const r = await fetch(`${API}/contract/${ROBINHOOD.id}/${address}`)
  return r.ok ? ((await r.json()) as { match: string | null }).match : null
}

if (!(await known())) {
  const r = await fetch(`${API}/verify/${ROBINHOOD.id}/${address}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      stdJsonInput: input,
      compilerVersion: solc.replace(/\.Emscripten.*$/, ''),
      contractIdentifier: `contracts/${name}.sol:${name}`,
      creationTransactionHash: tx ?? deployed.tx,
    }),
  })
  const sent = (await r.json()) as { verificationId?: string; message?: string }
  if (!sent.verificationId) throw new Error(`Sourcify did not take it: ${r.status} ${sent.message ?? ''}`)
  for (let i = 0; ; i++) {
    await new Promise(f => setTimeout(f, 3_000))
    const job = (await (await fetch(`${API}/verify/${sent.verificationId}`)).json()) as { isJobCompleted: boolean; error?: { message: string } }
    if (job.error) throw new Error(`Not verified: ${job.error.message}`)
    if (job.isJobCompleted) break
    if (i > 20) throw new Error(`Still working on it: ${API}/verify/${sent.verificationId}`)
  }
}
const match = await known()
console.log(`${name} ${address}: ${match === 'exact_match' ? 'exact match, down to the comments' : match ?? 'not verified'}`)
console.log(`https://repo.sourcify.dev/${ROBINHOOD.id}/${address}`)
if (!match) process.exitCode = 1
