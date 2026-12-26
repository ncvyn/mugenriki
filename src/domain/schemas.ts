import { z } from 'astro/zod'
import { isValidManilaDay } from './day'

const safeInt = z.number().int().refine(Number.isSafeInteger, 'Must be a safe integer')

export const daySchema = z.string().refine(isValidManilaDay, 'Invalid day')

export const itemNameSchema = z.string().trim().min(1).max(200)

export const saleLineInputSchema = z
  .object({
    name: itemNameSchema,
    qty: safeInt.positive(),
    amountC: safeInt.min(0),
  })
  .strict()

export const saleInputSchema = z
  .object({
    id: z.string().min(1),
    day: daySchema,
    lines: z.array(saleLineInputSchema).min(1).max(50),
  })
  .strict()

export const restockLineInputSchema = z
  .object({
    name: itemNameSchema,
    qty: safeInt.positive(),
    costC: safeInt.min(0).nullable(),
  })
  .strict()

export const restockInputSchema = z
  .object({
    id: z.string().min(1),
    day: daySchema,
    supplier: z.string().trim().max(200).optional(),
    lines: z.array(restockLineInputSchema).min(1).max(50),
  })
  .strict()

export type SaleInput = z.infer<typeof saleInputSchema>
export type SaleLineInput = z.infer<typeof saleLineInputSchema>
export type RestockInput = z.infer<typeof restockInputSchema>
export type RestockLineInput = z.infer<typeof restockLineInputSchema>
