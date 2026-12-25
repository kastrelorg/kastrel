import { createServer } from 'node:http'
import { formatEther, getAddress, isAddress, isHash } from 'viem'
import { POOL_MANAGER, ROBINHOOD } from '../src/robinhood.ts'
import { client, deployment, verify } from './factory.ts'

/*
 * Deploys the factory from the browser wallet of whoever runs this. The page asks that wallet to
 * sign one contract creation; no private key is typed, read or stored anywhere. The result is
 * checked against the compiled code and written to deployments/robinhood.json, which the app reads.
 */

const PORT = 4010

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Deploy the Kastrel factory</title>
<style>body{font:16px/1.6 system-ui;background:#0d0d0d;color:#eee;max-width:640px;margin:8vh auto;padding:0 20px}button{font:inherit;padding:10px 18px;border-radius:10px;border:0;background:#f0a24c;color:#1a1005;cursor:pointer}button:disabled{opacity:.5}dt{color:#999}dd{margin:0 0 10px;word-break:break-all}pre{white-space:pre-wrap;word-break:break-all;background:#171717;padding:14px;border-radius:10px}</style>
<h1>Deploy the Kastrel factory</h1>
<p>One transaction on Robinhood Chain (chain ${ROBINHOOD.id}), signed by your own wallet. The account you sign with becomes the guardian: it can pause the agent for everyone and nothing else.</p>
<dl><dt>Pool manager</dt><dd>${POOL_MANAGER}</dd><dt>Estimated cost</dt><dd id="cost">Connect to see it</dd></dl>
<button id="go">Connect and deploy</button><pre id="log">Waiting.</pre>
<script>
const log = t => { document.getElementById('log').textContent = t }
const chain = { chainId: '0x${ROBINHOOD.id.toString(16)}', chainName: '${ROBINHOOD.name}', nativeCurrency: ${JSON.stringify(ROBINHOOD.nativeCurrency)}, rpcUrls: ['${ROBINHOOD.rpcUrls.default.http[0]}'], blockExplorerUrls: ['${ROBINHOOD.blockExplorers.default.url}'] }
const api = async (path, body) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j }
document.getElementById('go').onclick = async e => {
  e.target.disabled = true
  try {
    const w = window.ethereum
    if (!w) throw new Error('No browser wallet found. Open this page in the browser that has MetaMask or Rabby.')
    const [from] = await w.request({ method: 'eth_requestAccounts' })
    try { await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] }) }
    catch (err) { if (err.code !== 4902) throw err; await w.request({ method: 'wallet_addEthereumChain', params: [chain] }) }
    const { to, data, cost, balance } = await api('/plan', { from })
    document.getElementById('cost').textContent = cost + ' ETH, you have ' + balance + ' ETH'
    log('Confirm in your wallet.')
    const tx = await w.request({ method: 'eth_sendTransaction', params: [{ from, to, data }] })
    log('Sent: ' + tx + '\\nWaiting for it to land.')
    log('Deployed and checked.\\n' + JSON.stringify(await api('/verify', { tx, from }), null, 2) + '\\n\\nSaved to packages/chain/deployments/robinhood.json. You can close this page.')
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
      const call = deployment(body.from)
      const [gas, price, balance] = await Promise.all([client.estimateGas({ account: body.from, ...call }), client.getGasPrice(), client.getBalance({ address: body.from })])
      return send(200, JSON.stringify({ ...call, cost: formatEther(gas * price), balance: formatEther(balance) }))
    }
    if (req.url === '/verify' && body.tx && isHash(body.tx) && body.from && isAddress(body.from)) {
      const out = await verify(getAddress(body.from), body.tx)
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
