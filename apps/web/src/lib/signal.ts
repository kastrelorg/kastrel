import { useSyncExternalStore } from 'react'

/** The smallest store that React can read: one value, a list of listeners. */
export interface Signal<T> {
  get(): T
  set(next: T): void
  update(fn: (now: T) => T): void
  subscribe(fn: () => void): () => void
}

export function signal<T>(value: T): Signal<T> {
  const first = value
  const subs = new Set<() => void>()
  const s: Signal<T> & { first: T } = {
    first,
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return
      value = next
      for (const fn of subs) fn()
    },
    update: fn => s.set(fn(value)),
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
  return s
}

/** The server and the first client render both see the initial value, so hydration always matches. */
export const useSignal = <T>(s: Signal<T>): T => useSyncExternalStore(s.subscribe, s.get, () => (s as Signal<T> & { first: T }).first)
