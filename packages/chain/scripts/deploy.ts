import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createPublicClient, encodeDeployData, formatEther, getAddress, http, isAddress, isHash, type Address, type Hash } from 'viem'
import { FACTORY_ABI } from '../src/abi.ts'
import { ELYSIUM, POOL_MANAGERS } from '../src/elysium.ts'
import { build } from './solidity.ts'

/*
 * Deploys the factory from the browser wallet of whoever runs this. The page asks that wallet to
 * sign one contract creation; no private key is typed, read or stored anywhere. The result is
 * checked against the compiled code and written to deployments/elysium.json, which the app reads.
 */

const PORT = 4010
const FILE = join(import.meta.dirname, '..', 'deployments', 'elysium.json')
const client = createPublicClient({ chain: ELYSIUM, transport: http(process.env.ELYSIUM_RPC_URL, { timeout: 30_000 }) })
const { contracts } = build({ tests: false })
const factory = contracts.KastrelWalletFactory
const initCode = (guardian: Address) => encodeDeployData({ abi: factory.abi, bytecode: factory.bytecode, args: [...POOL_MANAGERS, guardian] })

/** The code on chain must be this code: same bytes everywhere except where the constructor wrote its immutables. */
async function verify(tx: Hash) {
  const receipt = await client.waitForTransactionReceipt({ hash: tx, timeout: 90_000 })
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('The transaction did not create a contract.')
  const address = getAddress(receipt.contractAddress)
  const read = (functionName: 'poolManager' | 'launchPoolManager' | 'guardian') => client.readContract({ address, abi: FACTORY_ABI, functionName }) as Promise<Address>
  const [code, first, second, guardian] = await Promise.all([client.getCode({ address }), read('poolManager'), read('launchPoolManager'), read('guardian')])
  const { data: expected } = await client.call({ account: guardian, data: initCode(guardian) })
  if (!code || code !== expected) throw new Error(`The code at ${address} is not the compiled factory.`)
  if (first.toLowerCase() !== POOL_MANAGERS[0] || second.toLowerCase() !== POOL_MANAGERS[1]) throw new Error('The factory has other pool managers.')
  const out = { factory: address, guardian, tx, block: Number(receipt.blockNumber), solc: build({ tests: false }).solc }
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`)
  return out
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Deploy the Kastrel factory</title>
<style>body{font:16px/1.6 system-ui;background:#0d0d0d;color:#eee;max-width:640px;margin:8vh auto;padding:0 20px}button{font:inherit;padding:10px 18px;border-radius:10px;border:0;background:#f0a24c;color:#1a1005;cursor:pointer}button:disabled{opacity:.5}dt{color:#999}dd{margin:0 0 10px;word-break:break-all}pre{white-space:pre-wrap;word-break:break-all;background:#171717;padding:14px;border-radius:10px}</style>
<h1>Deploy the Kastrel factory</h1>
<p>One transaction on Elysium (chain ${ELYSIUM.id}), signed by your own wallet. The account you sign with becomes the guardian: it can pause the agent for everyone and nothing else.</p>
<dl><dt>Pool managers</dt><dd>${POOL_MANAGERS.join('<br>')}</dd><dt>Estimated cost</dt><dd id="cost">Connect to see it</dd></dl>
<button id="go">Connect and deploy</button><pre id="log">Waiting.</pre>
<script>
const log = t => { document.getElementById('log').textContent = t }
const chain = { chainId: '0x${ELYSIUM.id.toString(16)}', chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: ['${ELYSIUM.rpcUrls.default.http[0]}'], blockExplorerUrls: ['${ELYSIUM.blockExplorers.default.url}'] }
const api = async (path, body) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j }
document.getElementById('go').onclick = async e => {
  e.target.disabled = true
  try {
    const w = window.ethereum
    if (!w) throw new Error('No browser wallet found. Open this page in the browser that has MetaMask or Rabby.')
    const [from] = await w.request({ method: 'eth_requestAccounts' })
    try { await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] }) }
    catch (err) { if (err.code !== 4902) throw err; await w.request({ method: 'wallet_addEthereumChain', params: [chain] }) }
    const { data, cost, balance } = await api('/plan', { from })
    document.getElementById('cost').textContent = cost + ' HYPE, you have ' + balance + ' HYPE'
    log('Confirm in your wallet.')
    const tx = await w.request({ method: 'eth_sendTransaction', params: [{ from, data }] })
    log('Sent: ' + tx + '\\nWaiting for it to land.')
    log('Deployed and checked.\\n' + JSON.stringify(await api('/verify', { tx }), null, 2) + '\\n\\nSaved to packages/chain/deployments/elysium.json. You can close this page.')
  } catch (err) { log(err.message || String(err)); e.target.disabled = false }
}
</script></html>`

const server = createServer(async (req, res) => {
  const send = (status: number, body: string, type = 'application/json') => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
  // only this page may talk to it, not another site open in the same browser
  if (req.headers.host !== `localhost:${PORT}` || (req.headers.origin && req.headers.origin !== `http://localhost:${PORT}`)) return send(403, '{"error":"wrong origin"}')
  if (req.method === 'GET') return req.url === '/' ? send(200, page, 'text/html; charset=utf-8') : send(404, '{}')
  try {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text) as { from?: string; tx?: string }
    if (req.url === '/plan' && body.from && isAddress(body.from)) {
      const data = initCode(body.from)
      const [gas, price, balance] = await Promise.all([client.estimateGas({ account: body.from, data }), client.getGasPrice(), client.getBalance({ address: body.from })])
      return send(200, JSON.stringify({ data, cost: formatEther(gas * price), balance: formatEther(balance) }))
    }
    if (req.url === '/verify' && body.tx && isHash(body.tx)) {
      const out = await verify(body.tx)
      console.log('deployed and verified', out)
      return send(200, JSON.stringify(out))
    }
    send(404, '{"error":"unknown request"}')
  } catch (e) {
    console.error(e)
    send(500, JSON.stringify({ error: e instanceof Error ? e.message.split('\n')[0] : String(e) }))
  }
})
server.listen(PORT, 'localhost', () => console.log(`Open http://localhost:${PORT} in the browser that has your wallet.`))
