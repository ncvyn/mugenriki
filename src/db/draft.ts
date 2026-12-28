import { sql } from 'drizzle-orm'
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Db } from './client'

export type SaveResult =
  | { status: 'saved' }
  | { status: 'already-saved' }
  | { status: 'conflict'; reason: string }
  | { status: 'rejected'; reason: string }

/** Every entry table that stores client drafts carries the same id, author
 * and request-hash columns the idempotent-draft protocol reads back. */
type DraftTable = SQLiteTable & {
  id: AnySQLiteColumn
  requestHash: AnySQLiteColumn
  createdBy: AnySQLiteColumn
}

/**
 * Decides what a failed draft insert means, for every entry table: a row
 * with the same id, author and request hash is a retry of a draft that
 * already landed ("already-saved"); a row with the same id with anything
 * else different is a conflict; no row at all means the insert itself was
 * refused. This is the one implementation of the rule — saveSale,
 * saveExpense, saveRestock, saveStockCount and the replace paths all call
 * it with their own table.
 */
export async function classifyDraftInsertError(
  db: Db,
  table: DraftTable,
  id: string,
  requestHash: string,
  authorId: string,
  error: unknown,
): Promise<SaveResult> {
  const existing = await db
    .select({ requestHash: table.requestHash, createdBy: table.createdBy })
    .from(table)
    .where(sql`${table.id} = ${id}`)
  const row = existing[0]
  if (row && row.requestHash === requestHash && row.createdBy === authorId) {
    return { status: 'already-saved' }
  }
  if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
  return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
}
