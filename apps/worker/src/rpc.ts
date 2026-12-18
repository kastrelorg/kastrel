export interface Rpc {
  call<T>(method: string, params: unknown[]): Promise<T>
}

/** Plain JSON-RPC. Errors are thrown with the node's message, never turned into empty results. */
export function jsonRpc(url: string, fetchImpl: typeof fetch = fetch): Rpc {
  let id = 0
  return {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
      if (!r.ok) throw new Error(`rpc ${method}: http ${r.status}`)
      const body = (await r.json()) as { result?: T; error?: { message: string } }
      if (body.error) throw new Error(`rpc ${method}: ${body.error.message}`)
      return body.result as T
    },
  }
}

export const hex = (n: number) => `0x${n.toString(16)}`
