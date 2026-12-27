import { defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { itemPriceInputSchema, stockCountInputSchema, voidInputSchema } from '@/domain/schemas'
import { saveStockCount, setItemPrice, voidStockCount } from '@/db/stock'
import { mapResult, requireUser } from './sales'

export const saveStockCountAction = defineAction({
  input: stockCountInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await saveStockCount(getDb(env.DB), input, user.id))
  },
})

export const voidStockCountAction = defineAction({
  input: voidInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await voidStockCount(getDb(env.DB), input.id, user.id))
  },
})

export const setItemPriceAction = defineAction({
  input: itemPriceInputSchema,
  handler: async (input, context) => {
    requireUser(context)
    return mapResult(await setItemPrice(getDb(env.DB), input))
  },
})
