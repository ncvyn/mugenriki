import { sql } from 'drizzle-orm'
import { daysInManilaMonth, startOfNextManilaMonth } from '@/domain/day'
import { dayFigures, type DayFigures, type MoneyLine, type MoneyLineKind } from '@/domain/profit'
import type { Db } from './client'

/** Per-day figures for one Manila month. The net-sales fields are the
 * same as before; the profit fields come from the domain profit rules
 * (src/domain/profit.ts): knownMarginC, profitC (null whenever any live
 * line lacks cost), lacksCost, unknownCostSalesC, unknownCostAmountC and
 * unknownCostLines. */
export interface MonthDayFigures extends DayFigures {
  /** Sales - returns - expenses for the day: the same value as netSalesC,
   * kept under the name the overview API and view already use. */
  netC: number
}

interface LineRow {
  day: string
  kind: MoneyLineKind
  amount_c: number
  cost_c: number | null
}

interface ExpenseRow {
  day: string
  expenses_c: number
}

/**
 * Per-day figures for one Manila month, from live rows only
 * (voided_at IS NULL): sales and returns are the summed
 * sale_lines.amount_c of live sales by kind, expenses are summed live
 * expenses, and net = sales - returns - expenses. Every line's cost_c is
 * read as well, so each day's figures run through the domain profit
 * rules (dayFigures): profit is final only when every live line has known
 * cost. Every calendar day of the month is returned in date order,
 * filled with zeros when nothing was recorded. Throws RangeError for an
 * invalid YYYY-MM before querying.
 */
export async function getMonthDays(db: Db, month: string): Promise<MonthDayFigures[]> {
  const days = daysInManilaMonth(month)
  const firstDay = `${month}-01`
  const nextMonthStart = startOfNextManilaMonth(month)

  const lineRows = await db.all<LineRow>(sql`
    SELECT s.day AS day, s.kind AS kind, l.amount_c AS amount_c, l.cost_c AS cost_c
    FROM sales s
    JOIN sale_lines l ON l.sale_id = s.id
    WHERE s.voided_at IS NULL
      AND s.day >= ${firstDay}
      AND s.day < ${nextMonthStart}
  `)
  const expenseRows = await db.all<ExpenseRow>(sql`
    SELECT day, SUM(amount_c) AS expenses_c
    FROM expenses
    WHERE voided_at IS NULL
      AND day >= ${firstDay}
      AND day < ${nextMonthStart}
    GROUP BY day
  `)

  const linesByDay = new Map<string, MoneyLine[]>()
  for (const row of lineRows) {
    const line: MoneyLine = { kind: row.kind, amountC: row.amount_c, costC: row.cost_c }
    const lines = linesByDay.get(row.day)
    if (lines) lines.push(line)
    else linesByDay.set(row.day, [line])
  }
  const expensesByDay = new Map(expenseRows.map((row) => [row.day, row.expenses_c]))

  return days.map((day) => {
    const figures = dayFigures({
      day,
      lines: linesByDay.get(day) ?? [],
      expensesC: expensesByDay.get(day) ?? 0,
    })
    return { ...figures, netC: figures.netSalesC }
  })
}

export interface BestSeller {
  name: string
  amountC: number
  /** Sale units minus returned units; null when no line in the group knows a quantity. */
  units: number | null
}

interface BestSellerRow {
  name: string
  amount_c: number
  units: number | null
}

const BEST_SELLER_LIMIT = 10

/**
 * The month's top-selling items, from a single aggregated query over live
 * rows only (voided_at IS NULL). Each group is one item (by item_id, shown
 * under its current name) or, for imported lines whose name matched no
 * item, the freehand description. Net amount is summed sale_lines.amount_c
 * of sales minus returns, so an item that was fully returned nets zero and
 * is not a best seller. Units sum qty of sales minus returns and are null
 * when no line in the group has a quantity (imported lines). Ranked by net
 * amount, ties broken by name, capped at `limit`. Throws RangeError for an
 * invalid YYYY-MM before querying.
 */
export async function getBestSellers(
  db: Db,
  month: string,
  limit = BEST_SELLER_LIMIT,
): Promise<BestSeller[]> {
  daysInManilaMonth(month) // validates the month, like getMonthDays
  const firstDay = `${month}-01`
  const nextMonthStart = startOfNextManilaMonth(month)

  const rows = await db.all<BestSellerRow>(sql`
    SELECT
      COALESCE(i.name, l.description) AS name,
      SUM(CASE WHEN s.kind = 'sale' THEN l.amount_c ELSE -l.amount_c END) AS amount_c,
      SUM(CASE WHEN s.kind = 'sale' THEN l.qty ELSE -l.qty END) AS units
    FROM sale_lines l
    JOIN sales s ON s.id = l.sale_id
    LEFT JOIN items i ON i.id = l.item_id
    WHERE s.voided_at IS NULL
      AND s.day >= ${firstDay}
      AND s.day < ${nextMonthStart}
    GROUP BY COALESCE(l.item_id, 'desc:' || l.description)
    HAVING SUM(CASE WHEN s.kind = 'sale' THEN l.amount_c ELSE -l.amount_c END) > 0
    ORDER BY amount_c DESC, name ASC
    LIMIT ${limit}
  `)

  return rows.map((row) => ({ name: row.name, amountC: row.amount_c, units: row.units }))
}
