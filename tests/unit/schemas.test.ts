import { describe, expect, test } from 'vitest'
import { saleInputSchema } from '@/domain/schemas'

const line = { itemId: 'item-1', qty: 1, amountC: 100 }

describe('sale input schema', () => {
  test('accepts 1 to 50 valid lines', () => {
    expect(
      saleInputSchema.parse({ id: 'sale-1', day: '2026-08-12', lines: [line] }),
    ).toMatchObject({ id: 'sale-1', day: '2026-08-12' })
    expect(
      saleInputSchema.safeParse({
        id: 'sale-2',
        day: '2026-08-12',
        lines: Array.from({ length: 50 }, () => line),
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
        lines: Array.from({ length: 51 }, () => line),
      }).success,
    ).toBe(false)
  })

  test('requires positive integer quantities', () => {
    for (const qty of [0, -1, 1.5]) {
      expect(
        saleInputSchema.safeParse({
          id: 's',
          day: '2026-08-12',
          lines: [{ ...line, qty }],
        }).success,
      ).toBe(false)
    }
  })

  test('requires amounts >= 0', () => {
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ ...line, amountC: -1 }],
      }).success,
    ).toBe(false)
  })

  test('rejects unknown author or cost fields', () => {
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        author: 'someone',
        lines: [line],
      }).success,
    ).toBe(false)
    expect(
      saleInputSchema.safeParse({
        id: 's',
        day: '2026-08-12',
        lines: [{ ...line, costC: 0 }],
      }).success,
    ).toBe(false)
  })

  test('rejects invalid days', () => {
    expect(
      saleInputSchema.safeParse({ id: 's', day: '2026-13-01', lines: [line] }).success,
    ).toBe(false)
  })
})
