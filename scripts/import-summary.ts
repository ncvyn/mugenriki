import type {
  ClassifiedLog,
  DayCheck,
  ImportPlan,
  ImportSummary,
  ItemPlan,
  MonthlyFigure,
  SalePlan,
} from './import-plan.ts'

/**
 * Totals and reconciliation (plan Import rule 1): the import summary, the
 * per-day check against the sheet's own Total and Net rows, and the monthly
 * check against the summary sheet. Also owns the workbook's month spellings
 * ('Sep' on the day log, 'Sept' on the summary sheet).
 */

const MONTHS: Readonly<Record<string, number>> = {
  Jan: 1,
  Feb: 2,
  March: 3,
  April: 4,
  May: 5,
  June: 6,
  July: 7,
  Aug: 8,
  Sep: 9,
  Sept: 9,
  Oct: 10,
  Nov: 11,
  Dec: 12,
}

const CENTAVOS = 100

export function monthNumberOf(label: string): number | undefined {
  return MONTHS[label]
}

export function buildSummary(log: ClassifiedLog, sales: readonly SalePlan[], items: readonly ItemPlan[]): ImportSummary {
  const dayChecks: DayCheck[] = [...log.dayTotals.keys()].sort().map((day) => {
    const dayLines = log.linesByDay.get(day) ?? []
    return {
      day,
      lineSum: dayLines.reduce((sum, line) => sum + line.amountC, 0),
      total: log.dayTotals.get(day)!.total,
      totalRow: log.dayTotals.get(day)!.totalRow,
      expenseSum: log.expenses
        .filter((expense) => expense.day === day)
        .reduce((sum, expense) => sum + expense.amountC, 0),
      net: log.dayTotals.get(day)!.net,
      netRow: log.dayTotals.get(day)!.netRow,
    }
  })

  const perMonth = new Map<string, { sales: number; expenses: number }>()
  for (const line of log.lines) {
    const month = line.day.slice(0, 7)
    const entry = perMonth.get(month) ?? { sales: 0, expenses: 0 }
    entry.sales += line.amountC
    perMonth.set(month, entry)
  }
  for (const expense of log.expenses) {
    const month = expense.day.slice(0, 7)
    const entry = perMonth.get(month) ?? { sales: 0, expenses: 0 }
    entry.expenses += expense.amountC
    perMonth.set(month, entry)
  }

  const totalSalesC = log.lines.reduce((sum, line) => sum + line.amountC, 0)
  const totalExpensesC = log.expenses.reduce((sum, expense) => sum + expense.amountC, 0)

  return {
    saleLineCount: log.lines.length,
    saleDayCount: sales.length,
    expenseCount: log.expenses.length,
    itemCount: items.length,
    totalSalesPesos: totalSalesC / CENTAVOS,
    totalExpensesPesos: totalExpensesC / CENTAVOS,
    netPesos: (totalSalesC - totalExpensesC) / CENTAVOS,
    perMonth: [...perMonth.keys()].sort().map((month) => ({
      month,
      salesPesos: perMonth.get(month)!.sales / CENTAVOS,
      expensesPesos: perMonth.get(month)!.expenses / CENTAVOS,
    })),
    dayChecks,
  }
}

/** Rule 1: the sheet's own Total and Net rows are the reconciliation target.
 * A day without sale lines has no Total row, so the Net row is checked
 * against the line sum directly. */
export function reconcile(plan: ImportPlan): string[] {
  const failures: string[] = []
  for (const check of plan.summary.dayChecks) {
    if (check.net === null) {
      failures.push(`day ${check.day}: the sheet has no Net row to check that day`)
      continue
    }
    if (check.total !== null && check.lineSum !== check.total) {
      failures.push(
        `day ${check.day}: sale lines sum ${check.lineSum / CENTAVOS} but the Total row says ${check.total / CENTAVOS}`,
      )
    }
    if (check.net !== check.lineSum - check.expenseSum) {
      failures.push(
        `day ${check.day}: lines minus expenses is ${(check.lineSum - check.expenseSum) / CENTAVOS} but the Net row says ${check.net / CENTAVOS}`,
      )
    }
  }
  return failures
}

export function monthlyReconciliation(
  plan: ImportPlan,
  monthly: readonly MonthlyFigure[],
): { failures: string[]; warnings: string[] } {
  const failures: string[] = []
  const warnings: string[] = []
  const ours = new Map(plan.summary.perMonth.map((month) => [Number(month.month.slice(5, 7)), month]))
  for (const figure of monthly) {
    const monthNumber = monthNumberOf(figure.label)
    if (monthNumber === undefined) {
      failures.push(`unknown month label '${figure.label}' in the summary sheet`)
      continue
    }
    if (figure.total === 0 && figure.expenses === 0) continue
    const imported = ours.get(monthNumber)
    if (imported === undefined) {
      failures.push(`${figure.label}: the summary sheet has figures but no rows were imported`)
      continue
    }
    if (imported.expensesPesos !== figure.expenses) {
      failures.push(
        `${figure.label}: imported expenses ${imported.expensesPesos} but the summary sheet says ${figure.expenses}`,
      )
    }
    // The summary sheet's 'Total Daily Sales' row sums the daily Net rows, so
    // expenses are already deducted there.
    const net = imported.salesPesos - imported.expensesPesos
    if (net !== figure.total) {
      warnings.push(
        `${figure.label}: imported net (sales minus expenses) ${net} but the summary sheet says ${figure.total} ` +
          '(the summary sheet is known to mis-reference a day cell; see .omo/evidence/import-spec.md)',
      )
    }
  }
  return { failures, warnings }
}
