import { decimal } from './amount.ts'
import type { OrderInput } from './read-chart.ts'
import type { TicketForm } from './view.ts'

/*
 * An order Kastrel suggests is a starting point: until it is approved, the user can change its numbers
 * on the card or in the ticket. The market, the side and the type stay, because the reason for the
 * trade is about those.
 */

export type PlanForm = Pick<TicketForm, 'margin' | 'leverage' | 'price' | 'sl' | 'tp'>

const typed = (x: number | undefined) => (x === undefined ? '' : String(x))
export const formOf = (o: OrderInput): PlanForm =>
  ({ margin: typed(o.margin), leverage: typed(o.leverage), price: o.type === 'market' ? '' : typed(o.price), sl: typed(o.stop_loss), tp: typed(o.take_profit) })

export const isChanged = (f: PlanForm, o: OrderInput): boolean => {
  const was = formOf(o)
  return (Object.keys(was) as (keyof PlanForm)[]).some(k => f[k].trim() !== was[k])
}

/** The order with the numbers in the fields, or what is wrong with them. Whether the engine takes it is asked on approval. */
export function planOf(o: OrderInput, f: PlanForm): OrderInput | string {
  const [margin, leverage, price, stop, target] = [f.margin, f.leverage, f.price, f.sl, f.tp].map(s => {
    const x = decimal(s)
    return x === null ? undefined : Number(x)
  })
  if (!margin) return 'Margin has to be a number above zero.'
  if (leverage === undefined || leverage < 1) return 'Leverage has to be a number from 1 up.'
  if (o.type !== 'market' && !price) return 'The order needs a price.'
  if (!stop) return 'My plans keep a stop. For an order without one, use the ticket.'
  if (f.tp.trim() && !target) return 'The target has to be a plain number, or empty.'
  const { take_profit: _, ...rest } = o
  return { ...rest, margin, leverage, stop_loss: stop, ...(o.type !== 'market' && { price }), ...(target && { take_profit: target }) }
}
