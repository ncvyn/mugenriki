import { z } from 'astro/zod'
import { isValidManilaDay } from './day'

const safeInt = z.number().int().refine(Number.isSafeInteger, 'Must be a safe integer')

export const daySchema = z.string().refine(isValidManilaDay, 'Invalid day')

export const saleLineInputSchema = z
  .object({
    itemId: z.string().min(1),
    qty: safeInt.positive(),
    amountC: safeInt.min(0),
    beforeCount: z.boolean().optional(),
  })
  .strict()

export const saleInputSchema = z
  .object({
    id: z.string().min(1),
    day: daySchema,
    lines: z.array(saleLineInputSchema).min(1).max(50),
  })
  .strict()

export type SaleInput = z.infer<typeof saleInputSchema>
export type SaleLineInput = z.infer<typeof saleLineInputSchema>
