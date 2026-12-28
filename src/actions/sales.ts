import { ActionError, defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { replaceSaleInputSchema, returnInputSchema, saleInputSchema, voidInputSchema } from '@/domain/schemas'
import { saveSale } from '@/db/sales'
import { saveReturn } from '@/db/returns'
import { replaceSale, voidEntry } from '@/db/entry-ops'
import type { SaveResult } from '@/db/draft'

export function requireUser(context: { locals: App.Locals }): { id: string } {
  const user = context.locals.user
  if (!user) {
    throw new ActionError({ code: 'UNAUTHORIZED', message: 'Sign in first.' })
  }
  return user
}

export function mapResult(result: SaveResult): { status: string } {
  if (result.status === 'conflict') {
    throw new ActionError({ code: 'CONFLICT', message: result.reason })
  }
  if (result.status === 'rejected') {
    throw new ActionError({ code: 'BAD_REQUEST', message: result.reason })
  }
  return { status: result.status }
}

export const saveSaleAction = defineAction({
  input: saleInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await saveSale(getDb(env.DB), input, user.id))
  },
})

export const saveReturnAction = defineAction({
  input: returnInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await saveReturn(getDb(env.DB), input, user.id))
  },
})

export const replaceSaleAction = defineAction({
  input: replaceSaleInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await replaceSale(getDb(env.DB), input, user.id))
  },
})

export const voidSaleAction = defineAction({
  input: voidInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await voidEntry(getDb(env.DB), 'sale', input.id, user.id))
  },
})
