import { defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { expenseInputSchema, replaceExpenseInputSchema, voidInputSchema } from '@/domain/schemas'
import { saveExpense } from '@/db/expenses'
import { replaceExpense, voidEntry } from '@/db/entry-ops'
import { mapResult, requireUser } from './sales'

export const saveExpenseAction = defineAction({
  input: expenseInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await saveExpense(getDb(env.DB), input, user.id))
  },
})

export const replaceExpenseAction = defineAction({
  input: replaceExpenseInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await replaceExpense(getDb(env.DB), input, user.id))
  },
})

export const voidExpenseAction = defineAction({
  input: voidInputSchema,
  handler: async (input, context) => {
    const user = requireUser(context)
    return mapResult(await voidEntry(getDb(env.DB), 'expense', input.id, user.id))
  },
})
