import { defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { replaceRestockInputSchema, restockInputSchema, voidInputSchema } from '@/domain/schemas'
import { saveRestock } from '@/db/restocks'
import { replaceRestock, voidEntry } from '@/db/entry-ops'
import { mapResult, requireUser } from './sales'

export const saveRestockAction = defineAction({
  input: restockInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await saveRestock(getDb(env.DB), input, user.id))
  },
})

export const replaceRestockAction = defineAction({
  input: replaceRestockInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await replaceRestock(getDb(env.DB), input, user.id))
  },
})

export const voidRestockAction = defineAction({
  input: voidInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await voidEntry(getDb(env.DB), 'restock', input.id, user.id))
  },
})
