import { z } from 'astro/zod'
import { isValidManilaDay, isValidManilaMonth } from './day'

const safeInt = z.number().int().refine(Number.isSafeInteger, 'Must be a safe integer')

export const daySchema = z.string().refine(isValidManilaDay, 'Invalid day')

export const itemNameSchema = z.string().trim().min(1).max(200)

// The shared name helpers live in './names' (free of Astro imports so the
// node-run importer can share them); re-exported here for existing importers.
export { itemKey } from './names'

/** A backdated entry's position relative to that day's stock count. Absent
 * means 'after' (end of day), which was the behaviour before counts existed. */
export const countRelationSchema = z.enum(['before', 'after'])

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
    countRelation: countRelationSchema.optional(),
    lines: z.array(saleLineInputSchema).min(1).max(50),
  })
  .strict()

export const replaceSaleInputSchema = saleInputSchema.extend({
  replacesId: z.string().min(1),
})

export type ReplaceSaleInput = z.infer<typeof replaceSaleInputSchema>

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
    countRelation: countRelationSchema.optional(),
    supplier: z.string().trim().max(200).optional(),
    lines: z.array(restockLineInputSchema).min(1).max(50),
  })
  .strict()

export const replaceRestockInputSchema = restockInputSchema.extend({
  replacesId: z.string().min(1),
})

export type ReplaceRestockInput = z.infer<typeof replaceRestockInputSchema>

export const linkedReturnLineSchema = z
  .object({
    saleLineId: z.string().min(1),
    qty: safeInt.positive(),
    amountC: safeInt.min(0),
  })
  .strict()

export const unlinkedReturnLineSchema = z
  .object({
    name: itemNameSchema,
    qty: safeInt.positive(),
    amountC: safeInt.min(0),
    costC: safeInt.min(0).nullable().optional(),
  })
  .strict()

export const returnLineInputSchema = z.union([
  linkedReturnLineSchema,
  unlinkedReturnLineSchema,
])

export const returnInputSchema = z
  .object({
    id: z.string().min(1),
    day: daySchema,
    countRelation: countRelationSchema.optional(),
    saleId: z.string().min(1).optional(),
    resalable: z.boolean(),
    lines: z.array(returnLineInputSchema).min(1).max(50),
  })
  .strict()
  .superRefine((input, ctx) => {
    const linked = input.saleId !== undefined
    for (const [index, line] of input.lines.entries()) {
      const lineIsLinked = 'saleLineId' in line
      if (linked === lineIsLinked) continue
      ctx.addIssue({
        code: 'custom',
        path: ['lines', index],
        message: linked
          ? 'every line of a linked return needs saleLineId'
          : 'an unlinked return cannot reference sale lines',
      })
    }
  })

export type ReturnInput = z.infer<typeof returnInputSchema>
export type ReturnLineInput = z.infer<typeof returnLineInputSchema>

export const voidInputSchema = z
  .object({
    id: z.string().min(1),
  })
  .strict()

export type VoidInput = z.infer<typeof voidInputSchema>

export const expenseInputSchema = z
  .object({
    id: z.string().min(1),
    day: daySchema,
    description: z.string().trim().min(1).max(200),
    amountC: safeInt.positive(),
  })
  .strict()

export type ExpenseInput = z.infer<typeof expenseInputSchema>

export const replaceExpenseInputSchema = expenseInputSchema.extend({
  replacesId: z.string().min(1),
})

export type ReplaceExpenseInput = z.infer<typeof replaceExpenseInputSchema>

export const stockCountInputSchema = z
  .object({
    id: z.string().min(1),
    name: itemNameSchema,
    qty: safeInt.min(0),
  })
  .strict()

export type StockCountInput = z.infer<typeof stockCountInputSchema>

export const itemPriceInputSchema = z
  .object({
    id: z.string().min(1),
    priceC: safeInt.min(0).nullable(),
  })
  .strict()

export type ItemPriceInput = z.infer<typeof itemPriceInputSchema>

export const reportInputSchema = z
  .object({
    ym: z.string().refine(isValidManilaMonth, 'Invalid month'),
  })
  .strict()

export type SaleInput = z.infer<typeof saleInputSchema>
export type SaleLineInput = z.infer<typeof saleLineInputSchema>
export type RestockInput = z.infer<typeof restockInputSchema>
export type RestockLineInput = z.infer<typeof restockLineInputSchema>
