import { describe, expect, test } from 'vitest'
import {
  calculateProfit,
  dayFigures,
  monthFigures,
  scaleLineCost,
} from '@/domain/profit'

describe('profit and figures', () => {
  test('scales line cost from a restock with half-up rounding', () => {
    expect(scaleLineCost(1000, 1, 3)).toBe(333)
    expect(scaleLineCost(1001, 1, 2)).toBe(501)
    expect(scaleLineCost(999, 2, 4)).toBe(500)
    expect(scaleLineCost(null, 1, 2)).toBeNull()
    expect(() => scaleLineCost(100, 1, 0)).toThrow(/quantity/i)
  })

  test('Aug 12 lines total 64.00', () => {
    const day = dayFigures({
      day: '2026-08-12',
      expensesC: 0,
      lines: [
        { kind: 'sale', amountC: 2000, costC: null },
        { kind: 'sale', amountC: 1400, costC: null },
        { kind: 'sale', amountC: 3000, costC: null },
      ],
    })
    expect(day.salesC).toBe(6400)
    expect(day.netSalesC).toBe(6400)
    expect(day.profitC).toBeNull()
    expect(day.lacksCost).toBe(true)
    expect(day.unknownCostSalesC).toBe(6400)
  })

  test('May 7 net is -350.00', () => {
    const day = dayFigures({
      day: '2026-05-07',
      expensesC: 52000,
      lines: [
        { kind: 'sale', amountC: 15000, costC: null },
        { kind: 'sale', amountC: 2000, costC: null },
      ],
    })
    expect(day.salesC).toBe(17000)
    expect(day.expensesC).toBe(52000)
    expect(day.netSalesC).toBe(-35000)
  })

  test('NULL cost and 0 cost give different results', () => {
    const unknown = calculateProfit(
      [{ kind: 'sale', amountC: 10000, costC: null }],
      0,
    )
    const free = calculateProfit(
      [{ kind: 'sale', amountC: 10000, costC: 0 }],
      0,
    )
    expect(unknown.profitC).toBeNull()
    expect(unknown.lacksCost).toBe(true)
    expect(free.profitC).toBe(10000)
    expect(free.knownMarginC).toBe(10000)
    expect(free.lacksCost).toBe(false)
  })

  test('known margin counts only lines with known cost and expenses once', () => {
    const result = calculateProfit(
      [
        { kind: 'sale', amountC: 10000, costC: 6000 },
        { kind: 'sale', amountC: 5000, costC: null },
      ],
      1000,
    )
    expect(result.profitC).toBeNull()
    expect(result.knownMarginC).toBe(3000)
    expect(result.netSalesC).toBe(14000)
  })

  test('returns reverse revenue and proportionally returned cost', () => {
    const result = calculateProfit(
      [
        { kind: 'sale', amountC: 10000, costC: 6000 },
        { kind: 'return', amountC: 4000, costC: 2400 },
      ],
      1000,
    )
    expect(result.netSalesC).toBe(5000)
    expect(result.profitC).toBe(1400)
    expect(result.lacksCost).toBe(false)
  })

  test('counts every unknown-cost line, sale or return, and keeps profit null', () => {
    const result = calculateProfit(
      [
        { kind: 'sale', amountC: 10000, costC: 6000 },
        { kind: 'sale', amountC: 5000, costC: null },
        { kind: 'return', amountC: 4000, costC: null },
      ],
      1000,
    )
    expect(result.unknownCostLines).toBe(2)
    expect(result.unknownCostAmountC).toBe(9000)
    expect(result.unknownCostSalesC).toBe(5000)
    expect(result.lacksCost).toBe(true)
    expect(result.profitC).toBeNull()
    expect(result.knownMarginC).toBe(3000)
  })

  test('a day without lines has zero profit and no unknown lines', () => {
    const day = dayFigures({ day: '2026-08-05', lines: [], expensesC: 0 })
    expect(day.unknownCostLines).toBe(0)
    expect(day.unknownCostAmountC).toBe(0)
    expect(day.profitC).toBe(0)
    expect(day.lacksCost).toBe(false)
  })

  test('month totals aggregate days and stay incomplete if any day lacks cost', () => {
    const complete = monthFigures([
      dayFigures({
        day: '2026-08-01',
        expensesC: 1000,
        lines: [{ kind: 'sale', amountC: 10000, costC: 6000 }],
      }),
      dayFigures({
        day: '2026-08-02',
        expensesC: 0,
        lines: [{ kind: 'sale', amountC: 5000, costC: 0 }],
      }),
    ])
    expect(complete.salesC).toBe(15000)
    expect(complete.expensesC).toBe(1000)
    expect(complete.netSalesC).toBe(14000)
    expect(complete.profitC).toBe(8000)
    expect(complete.lacksCost).toBe(false)

    const incomplete = monthFigures([
      ...complete.days,
      dayFigures({
        day: '2026-08-03',
        expensesC: 0,
        lines: [{ kind: 'sale', amountC: 2000, costC: null }],
      }),
    ])
    expect(incomplete.profitC).toBeNull()
    expect(incomplete.lacksCost).toBe(true)
    expect(incomplete.unknownCostSalesC).toBe(2000)
  })

  test('month figures sum unknown-cost lines across days', () => {
    const month = monthFigures([
      dayFigures({
        day: '2026-08-01',
        expensesC: 0,
        lines: [{ kind: 'sale', amountC: 5000, costC: null }],
      }),
      dayFigures({
        day: '2026-08-02',
        expensesC: 0,
        lines: [
          { kind: 'sale', amountC: 2000, costC: 1000 },
          { kind: 'return', amountC: 500, costC: null },
        ],
      }),
    ])
    expect(month.unknownCostLines).toBe(2)
    expect(month.unknownCostAmountC).toBe(5500)
    expect(month.lacksCost).toBe(true)
    expect(month.profitC).toBeNull()
  })
})
