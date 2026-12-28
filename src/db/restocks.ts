import { canonicalJson, sha256Hex } from '@/domain/hash'
import type { RestockInput } from '@/domain/schemas'
import { classifyDraftInsertError, type SaveResult } from './draft'
import { ensureItem } from './items'
import { countAwareStockTimes } from './stock'
import { restockLines, restocks } from './schema'
import type { Db } from './client'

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
    return classifyDraftInsertError(db, restocks, input.id, requestHash, authorId, error)
  }
}
