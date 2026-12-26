import { ActionError, defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { saleInputSchema } from '@/domain/schemas'
import { saveSale } from '@/db/sales'

export const saveSaleAction = defineAction({
  input: saleInputSchema,
  handler: async (input, context) => {
    const user = context.locals.user
    if (!user) {
      throw new ActionError({ code: 'UNAUTHORIZED', message: 'Sign in to record a sale.' })
    }
    const result = await saveSale(getDb(env.DB), input, user.id)
    if (result.status === 'conflict') {
      throw new ActionError({ code: 'CONFLICT', message: result.reason })
    }
    if (result.status === 'rejected') {
      throw new ActionError({ code: 'BAD_REQUEST', message: result.reason })
    }
    return { status: result.status }
  },
})
