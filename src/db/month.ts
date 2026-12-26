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
