import { signal } from './signal.ts'

/** The first chart has its candles, or says why not. */
export const chartSettled = signal(false)
/** The intro has left. What should be seen from its first move, such as the agent, waits for this. */
export const opened = signal(false)
