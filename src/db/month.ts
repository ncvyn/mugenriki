import { sql } from 'drizzle-orm'
import { daysInManilaMonth, startOfNextManilaMonth } from '@/domain/day'
import type { Db } from './client'

export interface MonthDayFigures {
  day: string
  salesC: number
  returnsC: number
  expensesC: number
  netC: number
}

interface AggregatedRow {
  day: string
  sales_c: number
  returns_c: number
  expenses_c: number
}

/**
 * Per-day figures for one Manila month, from a single aggregated query over
 * live rows only (voided_at IS NULL): sales and returns are the summed
 * sale_lines.amount_c of live sales by kind, expenses are summed live
 * expenses, and net = sales - returns - expenses. Every calendar day of the
 * month is returned in date order, filled with zeros when nothing was
 * recorded. Throws RangeError for an invalid YYYY-MM before querying.
 */
export async function getMonthDays(db: Db, month: string): Promise<MonthDayFigures[]> {
  const days = daysInManilaMonth(month)
  const firstDay = `${month}-01`
  const nextMonthStart = startOfNextManilaMonth(month)

  const rows = await db.all<AggregatedRow>(sql`
    WITH per_day AS (
      SELECT
        s.day AS day,
        CASE WHEN s.kind = 'sale' THEN COALESCE(l.total, 0) ELSE 0 END AS sales_c,
        CASE WHEN s.kind = 'return' THEN COALESCE(l.total, 0) ELSE 0 END AS returns_c,
        0 AS expenses_c
      FROM sales s
      LEFT JOIN (
        SELECT sale_id, SUM(amount_c) AS total
        FROM sale_lines
        GROUP BY sale_id
      ) l ON l.sale_id = s.id
      WHERE s.voided_at IS NULL
        AND s.day >= ${firstDay}
        AND s.day < ${nextMonthStart}
      UNION ALL
      SELECT e.day, 0, 0, e.amount_c
      FROM expenses e
      WHERE e.voided_at IS NULL
        AND e.day >= ${firstDay}
        AND e.day < ${nextMonthStart}
    )
    SELECT
      day,
      SUM(sales_c) AS sales_c,
      SUM(returns_c) AS returns_c,
      SUM(expenses_c) AS expenses_c
    FROM per_day
    GROUP BY day
    ORDER BY day
  `)

  const byDay = new Map(rows.map((row) => [row.day, row]))
  return days.map((day) => {
    const row = byDay.get(day)
    const salesC = row?.sales_c ?? 0
    const returnsC = row?.returns_c ?? 0
    const expensesC = row?.expenses_c ?? 0
    return { day, salesC, returnsC, expensesC, netC: salesC - returnsC - expensesC }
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
