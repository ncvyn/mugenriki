import { canonicalJson, sha256Hex } from '@/domain/hash'
import type { ExpenseInput } from '@/domain/schemas'
import { classifyDraftInsertError, type SaveResult } from './draft'
import { expenses } from './schema'
import type { Db } from './client'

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
    return classifyDraftInsertError(db, expenses, input.id, requestHash, authorId, error)
  }
}
