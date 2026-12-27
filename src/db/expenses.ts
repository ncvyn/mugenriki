import { sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import type { ExpenseInput } from '@/domain/schemas'
import { expenses } from './schema'
import type { Db } from './client'
import type { SaveResult } from './sales'

export async function expenseRequestHash(input: ExpenseInput): Promise<string> {
  return sha256Hex(canonicalJson({ day: input.day, description: input.description, amountC: input.amountC }))
}

/**
 * Saves an expense as one insert with the same id and request-hash semantics
 * as saveSale and saveRestock: retrying the same draft is "already-saved",
 * the same id with different content is a conflict, and a failed save keeps
 * the draft untouched on the client.
 */
export async function saveExpense(
  db: Db,
  input: ExpenseInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const requestHash = await expenseRequestHash(input)

  try {
    await db.batch([
      db.insert(expenses).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        source: 'app',
        day: input.day,
        description: input.description,
        amountC: input.amountC,
      }),
    ])
    return { status: 'saved' }
  } catch (error) {
    return await classifyExpenseError(db, input.id, requestHash, authorId, error)
  }
}

/**
 * Decides what a failed expense insert means: a row with the same id, author
 * and request hash is a retry of a draft that already landed ("already
 * saved"); a row with the same id and anything else different is a conflict;
 * no row at all means the insert itself was refused.
 */
export async function classifyExpenseError(
  db: Db,
  id: string,
  requestHash: string,
  authorId: string,
  error: unknown,
): Promise<SaveResult> {
  const existing = await db
    .select({ requestHash: expenses.requestHash, createdBy: expenses.createdBy })
    .from(expenses)
    .where(sql`${expenses.id} = ${id}`)
  const row = existing[0]
  if (row && row.requestHash === requestHash && row.createdBy === authorId) {
    return { status: 'already-saved' }
  }
  if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
  return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
}
