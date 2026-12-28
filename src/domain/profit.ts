export type MoneyLineKind = 'sale' | 'return'

export interface MoneyLine {
  kind: MoneyLineKind
  amountC: number
  costC: number | null
}

export interface ProfitSummary {
  salesC: number
  returnsC: number
  expensesC: number
  netSalesC: number
  knownMarginC: number
  profitC: number | null
  lacksCost: boolean
  unknownCostSalesC: number
  unknownCostAmountC: number
  /** How many lines (sales and returns) have unknown cost. */
  unknownCostLines: number
}

export interface DayInput {
  day: string
  lines: readonly MoneyLine[]
  expensesC: number
}

export interface DayFigures extends ProfitSummary {
  day: string
}

export interface MonthFigures extends ProfitSummary {
  days: DayFigures[]
}

export function scaleLineCost(
  restockCostC: number | null,
  saleQty: number,
  restockQty: number,
): number | null {
  if (!Number.isInteger(saleQty) || saleQty <= 0) {
    throw new RangeError('Sale quantity must be a positive integer')
  }
  if (!Number.isInteger(restockQty) || restockQty <= 0) {
    throw new RangeError('Restock quantity must be a positive integer')
  }
  if (restockCostC === null) return null
  if (!Number.isInteger(restockCostC) || restockCostC < 0) {
    throw new RangeError('Restock cost must be a non-negative integer')
  }
  const numerator = restockCostC * saleQty
  return Math.floor((2 * numerator + restockQty) / (2 * restockQty))
}

export function calculateProfit(
  lines: readonly MoneyLine[],
  expensesC: number,
): ProfitSummary {
  let salesC = 0
  let returnsC = 0
  let knownLineMarginC = 0
  let unknownCostSalesC = 0
  let unknownCostAmountC = 0
  let unknownCostLines = 0
  let lacksCost = false

  for (const line of lines) {
    if (line.kind === 'sale') salesC += line.amountC
    else returnsC += line.amountC

    if (line.costC === null) {
      lacksCost = true
      unknownCostAmountC += line.amountC
      unknownCostLines += 1
      if (line.kind === 'sale') unknownCostSalesC += line.amountC
    } else {
      const margin = line.amountC - line.costC
      knownLineMarginC += line.kind === 'sale' ? margin : -margin
    }
  }

  const netSalesC = salesC - returnsC - expensesC
  const knownMarginC = knownLineMarginC - expensesC
  return {
    salesC,
    returnsC,
    expensesC,
    netSalesC,
    knownMarginC,
    profitC: lacksCost ? null : knownMarginC,
    lacksCost,
    unknownCostSalesC,
    unknownCostAmountC,
    unknownCostLines,
  }
}

export function dayFigures(input: DayInput): DayFigures {
  return {
    day: input.day,
    ...calculateProfit(input.lines, input.expensesC),
  }
}

export function monthFigures(days: readonly DayFigures[]): MonthFigures {
  let salesC = 0
  let returnsC = 0
  let expensesC = 0
  let netSalesC = 0
  let knownMarginC = 0
  let unknownCostSalesC = 0
  let unknownCostAmountC = 0
  let unknownCostLines = 0
  let lacksCost = false
  let hasUnknownProfit = false

  for (const day of days) {
    salesC += day.salesC
    returnsC += day.returnsC
    expensesC += day.expensesC
    netSalesC += day.netSalesC
    knownMarginC += day.knownMarginC
    unknownCostSalesC += day.unknownCostSalesC
    unknownCostAmountC += day.unknownCostAmountC
    unknownCostLines += day.unknownCostLines
    if (day.lacksCost) lacksCost = true
    if (day.profitC === null) hasUnknownProfit = true
  }

  return {
    days: [...days],
    salesC,
    returnsC,
    expensesC,
    netSalesC,
    knownMarginC,
    profitC: lacksCost || hasUnknownProfit ? null : knownMarginC,
    lacksCost,
    unknownCostSalesC,
    unknownCostAmountC,
    unknownCostLines,
  }
}
