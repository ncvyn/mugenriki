import { sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import type { RestockInput } from '@/domain/schemas'
import { ensureItem } from './items'
import { countAwareStockTimes } from './stock'
import { restockLines, restocks } from './schema'
import type { Db } from './client'
import type { SaveResult } from './sales'

export async function restockRequestHash(input: RestockInput): Promise<string> {
  return sha256Hex(canonicalJson({ day: input.day, supplier: input.supplier ?? null, lines: input.lines }))
}

/**
 * Saves a restock (a purchase from a supplier) as one batch of plain inserts
 * with the same id and request-hash semantics as saveSale: retrying the same
 * draft is "already-saved", the same id with different content is a conflict.
 */
export async function saveRestock(
  db: Db,
  input: RestockInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const requestHash = await restockRequestHash(input)
  const itemIds: string[] = []
  for (const line of input.lines) {
    itemIds.push(await ensureItem(db, line.name))
  }
  const stockByItem = await countAwareStockTimes(db, itemIds, input.day, now, input.countRelation)

  try {
    await db.batch([
      db.insert(restocks).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        day: input.day,
        supplier: input.supplier ?? null,
      }),
      ...input.lines.map((line, index) =>
        db.insert(restockLines).values({
          restockId: input.id,
          lineNo: index + 1,
          itemId: itemIds[index] as string,
          qty: line.qty,
          costC: line.costC,
          stockAt: stockByItem.get(itemIds[index] as string) as number,
        }),
      ),
    ])
    return { status: 'saved' }
  } catch (error) {
    return await classifyRestockError(db, input.id, requestHash, authorId, error)
  }
}

async function classifyRestockError(
  db: Db,
  id: string,
  requestHash: string,
  authorId: string,
  error: unknown,
): Promise<SaveResult> {
  const existing = await db
    .select({ requestHash: restocks.requestHash, createdBy: restocks.createdBy })
    .from(restocks)
    .where(sql`${restocks.id} = ${id}`)
  const row = existing[0]
  if (row && row.requestHash === requestHash && row.createdBy === authorId) {
    return { status: 'already-saved' }
  }
  if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
  return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
}
