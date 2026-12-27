import { describe, expect, test } from 'vitest'
import { expenseInputSchema, restockInputSchema, saleInputSchema } from '@/domain/schemas'

const saleLine = { name: 'Bracelet', qty: 1, amountC: 100 }
const restockLine = { name: 'Bracelet', qty: 5, costC: null }

describe('sale input schema', () => {
  test('accepts 1 to 50 valid lines', () => {
    expect(
      saleInputSchema.parse({ id: 'sale-1', day: '2026-08-12', lines: [saleLine] }),
    ).toMatchObject({ id: 'sale-1', day: '2026-08-12' })
    expect(
      saleInputSchema.safeParse({
        id: 'sale-2',
        day: '2026-08-12',
        lines: Array.from({ length: 50 }, () => saleLine),
      }).success,
    ).toBe(true)
  })

  test('rejects zero or more than 50 lines', () => {
    expect(
      saleInputSchema.safeParse({ id: 's', day: '2026-08-12', lines: [] }).success,
    ).toBe(false)
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: Array.from({ length: 51 }, () => saleLine),
      }).success,
    ).toBe(false)
  })

  test('requires positive integer quantities', () => {
    for (const qty of [0, -1, 1.5]) {
      expect(
        saleInputSchema.safeParse({
          id: 's',
          day: '2026-08-12',
          lines: [{ ...saleLine, qty }],
        }).success,
      ).toBe(false)
    }
  })

  test('requires amounts >= 0 and trims names', () => {
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ ...saleLine, amountC: -1 }],
      }).success,
    ).toBe(false)
    expect(
      saleInputSchema.parse({
        id: 's',
        day: '2026-08-12',
        lines: [{ ...saleLine, name: '  Sheets  ' }],
      }).lines[0],
    ).toMatchObject({ name: 'Sheets' })
  })

  test('rejects unknown fields, so authors and costs cannot be forged', () => {
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        author: 'someone',
        lines: [saleLine],
      }).success,
    ).toBe(false)
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ ...saleLine, costC: 0 }],
      }).success,
    ).toBe(false)
  })

  test('rejects invalid days', () => {
    expect(
      saleInputSchema.safeParse({ id: 's', day: '2026-13-01', lines: [saleLine] }).success,
    ).toBe(false)
  })
})

describe('expense input schema', () => {
  test('accepts a day, trimmed description and a positive amount', () => {
    expect(
      expenseInputSchema.parse({
        id: 'expense-1',
        day: '2026-08-12',
        description: '  Transport  ',
        amountC: 35000,
      }),
    ).toMatchObject({ description: 'Transport', amountC: 35000 })
  })

  test('rejects zero amounts, empty descriptions, invalid days and unknown fields', () => {
    const base = { id: 'expense-1', day: '2026-08-12', description: 'Transport', amountC: 35000 }
    expect(expenseInputSchema.safeParse({ ...base, amountC: 0 }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ ...base, amountC: -1 }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ ...base, amountC: 1.5 }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ ...base, description: '   ' }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ ...base, day: '2026-13-01' }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ ...base, createdBy: 'someone' }).success).toBe(false)
  })
})

describe('restock input schema', () => {
  test('accepts lines with unknown cost and an optional supplier', () => {
    expect(
      restockInputSchema.parse({
        id: 'restock-1',
        day: '2026-08-12',
        supplier: 'Supplier Co',
        lines: [{ name: 'Sheets', qty: 10, costC: 6000 }],
      }),
    ).toMatchObject({ supplier: 'Supplier Co' })
    expect(
      restockInputSchema.safeParse({
        id: 'restock-2',
        day: '2026-08-12',
        lines: [restockLine],
      }).success,
    ).toBe(true)
  })

  test('rejects negative cost, zero quantity and unknown fields', () => {
    expect(
      restockInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ name: 'Sheets', qty: 1, costC: -1 }],
      }).success,
    ).toBe(false)
    expect(
      restockInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ name: 'Sheets', qty: 0, costC: null }],
      }).success,
    ).toBe(false)
    expect(
      restockInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        createdBy: 'someone',
        lines: [restockLine],
      }).success,
    ).toBe(false)
  })
})
