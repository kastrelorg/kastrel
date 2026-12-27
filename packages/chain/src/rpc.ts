import { fallback, type Transport } from 'viem'

/** The words of a machine that has not got the latest block yet. viem takes them for a wrong question and gives up. */
const BEHIND = /unsupported block number|header not found/i

/**
 * A public node is many machines behind one address, and now and then one that lags answers. The same
 * question a moment later reaches another one, so it is asked again. A real refusal comes back at once.
 */
export function patient(make: Transport, { times = 4, wait = 400 } = {}): Transport {
  return args => {
    const t = make(args)
    const request = async (q: never) => {
      for (let i = 1; ; i++) {
        try {
          return await t.request(q)
        } catch (e) {
          const { message = '', details = '' } = e as { message?: string; details?: string }
          if (i >= times || !BEHIND.test(`${message} ${details}`)) throw e
          await new Promise(r => setTimeout(r, wait * i))
        }
      }
    }
    return { ...t, request: request as typeof t.request }
  }
}

/**
 * The first node, or only the second where the first cannot be reached. Some providers block it, and a page
 * that waits for it on every question looks broken. One short question decides, and is asked again later.
 */
export function eitherOf(first: Transport, second: Transport, { within = 3_000, rest = 120_000 } = {}): Transport {
  return args => {
    const [probe, both, spare] = [first(args), fallback([first, second], { retryCount: 0 })(args), second(args)]
    let up: Promise<boolean> | undefined
    let asked = 0
    const reachable = () => {
      if (!up || Date.now() - asked > rest) {
        asked = Date.now()
        const answer = probe.request({ method: 'eth_chainId' }).then(() => true, () => false)
        up = Promise.race([answer, new Promise<boolean>(r => setTimeout(r, within, false))])
      }
      return up
    }
    const request = async (q: never) => ((await reachable()) ? both.request(q) : spare.request(q))
    return { ...both, request: request as typeof both.request }
  }
}
