/** In-process pub/sub. In production the same topics go over Redis so the web app's SSE routes can listen. */
export function createBus<Topics extends Record<string, unknown>>() {
  const subs = new Map<keyof Topics, Set<(data: never) => void>>()
  return {
    on<K extends keyof Topics>(topic: K, fn: (data: Topics[K]) => void): () => void {
      let set = subs.get(topic)
      if (!set) subs.set(topic, (set = new Set()))
      set.add(fn as (data: never) => void)
      return () => set.delete(fn as (data: never) => void)
    },
    emit<K extends keyof Topics>(topic: K, data: Topics[K]) {
      for (const fn of subs.get(topic) ?? []) (fn as (d: Topics[K]) => void)(data)
    },
  }
}

export type Bus<T extends Record<string, unknown>> = ReturnType<typeof createBus<T>>
