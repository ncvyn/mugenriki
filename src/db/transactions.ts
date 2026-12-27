import { sql } from 'drizzle-orm'
import type { Db } from './client'

export type TransactionType = 'sale' | 'return' | 'expense' | 'restock'

export interface TransactionRow {
  id: string
  type: TransactionType
  day: string
  createdAt: number
  summary: string
  amountC: number | null
  author: string | null
  voided: boolean
  cancelledBy: string | null
  source: 'app' | 'import'
}

export interface TransactionCursor {
  day: string
  createdAt: number
  id: string
}

export interface TransactionsPage {
  rows: TransactionRow[]
  nextCursor: TransactionCursor | null
}

interface RawRow {
  id: string
  type: TransactionType
  day: string
  created_at: number
  summary: string
  amount_c: number | null
  author: string | null
  cancelled_by: string | null
  source: 'app' | 'import'
  voided: number
}

const PAGE_SIZE_MAX = 100
const PAGE_SIZE_DEFAULT = 25

export function encodeCursor(cursor: TransactionCursor): string {
  return `${cursor.day}|${cursor.createdAt}|${cursor.id}`
}

export function decodeCursor(text: string | null | undefined): TransactionCursor | null {
  if (!text) return null
  const parts = text.split('|')
  const day = parts[0]
  const createdAt = Number(parts[1])
  const id = parts[2]
  if (!day || !Number.isSafeInteger(createdAt) || !id || parts.length !== 3) return null
  return { day, createdAt, id }
}

/**
 * Lists sales, returns, expenses and restocks newest-first in one query,
 * keyset-paginated by (day, created_at, id). Voided entries are included and
 * flagged so the list can strike them through instead of hiding history.
 */
export async function listTransactions(
  db: Db,
  options: { before?: TransactionCursor | null; limit?: number } = {},
): Promise<TransactionsPage> {
  const limit = Math.min(Math.max(options.limit ?? PAGE_SIZE_DEFAULT, 1), PAGE_SIZE_MAX)
  const before = options.before ?? null
  const beforeClause = before
    ? sql` AND (t.day, t.created_at, t.id) < (${before.day}, ${before.createdAt}, ${before.id}) `
    : sql``

  const raw = await db.all<RawRow>(sql`
    SELECT t.id, t.type, t.day, t.created_at, t.summary, t.amount_c, t.author, t.cancelled_by, t.source, t.voided
    FROM (
      SELECT s.id AS id, s.kind AS type, s.day AS day, s.created_at AS created_at,
             COALESCE((SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.id), 0) || ' line(s): ' ||
               COALESCE((SELECT MIN(l.description) FROM sale_lines l WHERE l.sale_id = s.id), '') AS summary,
             COALESCE((SELECT SUM(l.amount_c) FROM sale_lines l WHERE l.sale_id = s.id), 0) AS amount_c,
             (SELECT u.name FROM user u WHERE u.id = s.created_by) AS author,
             (SELECT u.name FROM user u WHERE u.id = s.voided_by) AS cancelled_by,
             s.source AS source,
             (s.voided_at IS NOT NULL) AS voided
      FROM sales s
      UNION ALL
      SELECT e.id, 'expense', e.day, e.created_at, e.description, e.amount_c,
             (SELECT u.name FROM user u WHERE u.id = e.created_by),
             (SELECT u.name FROM user u WHERE u.id = e.voided_by),
             e.source,
             (e.voided_at IS NOT NULL)
      FROM expenses e
      UNION ALL
      SELECT r.id, 'restock', r.day, r.created_at,
             COALESCE(r.supplier, 'supplier not recorded') || ': ' ||
               COALESCE((SELECT COUNT(*) FROM restock_lines l WHERE l.restock_id = r.id), 0) || ' line(s)',
             (SELECT SUM(l.cost_c) FROM restock_lines l WHERE l.restock_id = r.id),
             (SELECT u.name FROM user u WHERE u.id = r.created_by),
             (SELECT u.name FROM user u WHERE u.id = r.voided_by),
             'app',
             (r.voided_at IS NOT NULL)
      FROM restocks r
    ) t
    WHERE 1=1 ${beforeClause}
    ORDER BY t.day DESC, t.created_at DESC, t.id DESC
    LIMIT ${limit + 1}
  `)

  const hasMore = raw.length > limit
  const rows: TransactionRow[] = raw.slice(0, limit).map((row) => ({
    id: row.id,
    type: row.type,
    day: row.day,
    createdAt: row.created_at,
    summary: row.summary,
    amountC: row.amount_c,
    author: row.author,
    voided: row.voided === 1,
    cancelledBy: row.cancelled_by,
    source: row.source,
  }))
  const last = rows[rows.length - 1]
  return {
    rows,
    nextCursor: hasMore && last ? { day: last.day, createdAt: last.createdAt, id: last.id } : null,
  }
}

export interface EntryDetailLine {
  saleLineId: number | null
  name: string
  qty: number
  amountC: number
  costC: number | null
  remainingQty: number | null
  remainingAmountC: number | null
}

export interface EntryLinesDetail {
  id: string
  type: 'sale' | 'restock'
  day: string
  source: 'app' | 'import'
  voided: boolean
  supplier: string | null
  lines: EntryDetailLine[]
}

export interface ExpenseDetail {
  id: string
  type: 'expense'
  day: string
  source: 'app' | 'import'
  voided: boolean
  description: string
  amountC: number
}

export type EntryDetail = EntryLinesDetail | ExpenseDetail

interface DetailSaleRow {
  id: string
  day: string
  source: 'app' | 'import'
  voided: number
  kind: string
}

interface DetailSaleLineRow {
  id: number
  description: string
  qty: number | null
  amount_c: number
  cost_c: number | null
  returned_qty: number
  returned_amount: number
}

interface DetailRestockRow {
  id: string
  day: string
  supplier: string | null
  voided: number
}

interface DetailRestockLineRow {
  line_no: number
  description: string
  qty: number
  cost_c: number | null
}

interface DetailExpenseRow {
  id: string
  day: string
  source: 'app' | 'import'
  description: string
  amount_c: number
  voided: number
}

/**
 * One entry's lines with the quantity and refund still returnable on each,
 * for the Correct and Return flows. Returnable amounts count only live
 * returns, so cancelling or correcting a return releases its capacity.
 */
export async function getEntryDetail(db: Db, id: string): Promise<EntryDetail | null> {
  const sale = (await db.all<DetailSaleRow>(sql`
    SELECT id, day, source, kind, (voided_at IS NOT NULL) AS voided FROM sales WHERE id = ${id}
  `))[0]
  if (sale) {
    const lines = await db.all<DetailSaleLineRow>(sql`
      SELECT l.id, l.description, l.qty, l.amount_c, l.cost_c,
             COALESCE((
               SELECT SUM(rl.qty) FROM sale_lines rl
               JOIN sales rs ON rs.id = rl.sale_id
               WHERE rl.return_of = l.id AND rs.voided_at IS NULL
             ), 0) AS returned_qty,
             COALESCE((
               SELECT SUM(rl.amount_c) FROM sale_lines rl
               JOIN sales rs ON rs.id = rl.sale_id
               WHERE rl.return_of = l.id AND rs.voided_at IS NULL
             ), 0) AS returned_amount
      FROM sale_lines l WHERE l.sale_id = ${id} ORDER BY l.line_no
    `)
    return {
      id: sale.id,
      type: 'sale',
      day: sale.day,
      source: sale.source,
      voided: sale.voided === 1,
      supplier: null,
      lines: lines.map((line) => ({
        saleLineId: line.id,
        name: line.description,
        qty: line.qty ?? 0,
        amountC: line.amount_c,
        costC: line.cost_c,
        remainingQty: line.qty === null ? null : line.qty - line.returned_qty,
        remainingAmountC: line.amount_c - line.returned_amount,
      })),
    }
  }

  const restock = (await db.all<DetailRestockRow>(sql`
    SELECT id, day, supplier, (voided_at IS NOT NULL) AS voided FROM restocks WHERE id = ${id}
  `))[0]
  if (restock) {
    const lines = await db.all<DetailRestockLineRow>(sql`
      SELECT l.line_no, i.name AS description, l.qty, l.cost_c
      FROM restock_lines l JOIN items i ON i.id = l.item_id
      WHERE l.restock_id = ${id} ORDER BY l.line_no
    `)
    return {
      id: restock.id,
      type: 'restock',
      day: restock.day,
      source: 'app',
      voided: restock.voided === 1,
      supplier: restock.supplier,
      lines: lines.map((line) => ({
        saleLineId: null,
        name: line.description,
        qty: line.qty,
        amountC: line.cost_c ?? 0,
        costC: line.cost_c,
        remainingQty: null,
        remainingAmountC: null,
      })),
    }
  }

  const expense = (await db.all<DetailExpenseRow>(sql`
    SELECT id, day, source, description, amount_c, (voided_at IS NOT NULL) AS voided FROM expenses WHERE id = ${id}
  `))[0]
  if (!expense) return null
  return {
    id: expense.id,
    type: 'expense',
    day: expense.day,
    source: expense.source,
    voided: expense.voided === 1,
    description: expense.description,
    amountC: expense.amount_c,
  }
}
