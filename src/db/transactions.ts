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
    SELECT t.id, t.type, t.day, t.created_at, t.summary, t.amount_c, t.author, t.voided
    FROM (
      SELECT s.id AS id, s.kind AS type, s.day AS day, s.created_at AS created_at,
             COALESCE((SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.id), 0) || ' line(s): ' ||
               COALESCE((SELECT MIN(l.description) FROM sale_lines l WHERE l.sale_id = s.id), '') AS summary,
             COALESCE((SELECT SUM(l.amount_c) FROM sale_lines l WHERE l.sale_id = s.id), 0) AS amount_c,
             (SELECT u.name FROM user u WHERE u.id = s.created_by) AS author,
             (s.voided_at IS NOT NULL) AS voided
      FROM sales s
      UNION ALL
      SELECT e.id, 'expense', e.day, e.created_at, e.description, e.amount_c,
             (SELECT u.name FROM user u WHERE u.id = e.created_by),
             (e.voided_at IS NOT NULL)
      FROM expenses e
      UNION ALL
      SELECT r.id, 'restock', r.day, r.created_at,
             COALESCE(r.supplier, 'supplier not recorded') || ': ' ||
               COALESCE((SELECT COUNT(*) FROM restock_lines l WHERE l.restock_id = r.id), 0) || ' line(s)',
             (SELECT SUM(l.cost_c) FROM restock_lines l WHERE l.restock_id = r.id),
             (SELECT u.name FROM user u WHERE u.id = r.created_by),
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
  }))
  const last = rows[rows.length - 1]
  return {
    rows,
    nextCursor: hasMore && last ? { day: last.day, createdAt: last.createdAt, id: last.id } : null,
  }
}
