import { sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import { scaleLineCost } from '@/domain/profit'
import type { ReplaceExpenseInput, ReplaceRestockInput, ReplaceSaleInput } from '@/domain/schemas'
import { ensureItem } from './items'
import { expenses, restockLines, restocks, saleLines, sales } from './schema'
import { classifyInsertError, latestKnownCosts, stockTimeFor } from './sales'
import type { Db } from './client'
import type { RestockCostSource, SaveResult } from './sales'

type VoidTarget = 'sale' | 'restock' | 'expense'

interface SaleRow {
  id: string
  kind: string
  source: string
  voided_at: number | null
}

interface LineStockRow {
  item_id: string
  stock_at: number
}

async function saleById(db: Db, id: string): Promise<SaleRow | undefined> {
  return (await db.all<SaleRow>(sql`
    SELECT id, kind, source, voided_at FROM sales WHERE id = ${id}
  `))[0]
}

async function hasLiveReturns(db: Db, saleId: string): Promise<boolean> {
  const row = (await db.all<{ n: number }>(sql`
    SELECT COUNT(*) AS n
    FROM sale_lines rl
    JOIN sale_lines ol ON ol.id = rl.return_of
    JOIN sales rs ON rs.id = rl.sale_id
    WHERE ol.sale_id = ${saleId} AND rs.voided_at IS NULL AND rs.id <> ${saleId}
  `))[0]
  return (row?.n ?? 0) > 0
}

async function originalStockTimes(
  db: Db,
  table: 'sale_lines' | 'restock_lines',
  parentId: string,
): Promise<Map<string, number>> {
  const rows = await db.all<LineStockRow>(sql`
    SELECT item_id, stock_at FROM ${sql.raw(table)} WHERE ${sql.raw(table === 'sale_lines' ? 'sale_id' : 'restock_id')} = ${parentId}
  `)
  return new Map(rows.map((row) => [row.item_id, row.stock_at]))
}

/**
 * Cancels an entry with one guarded update; cancelling an already-cancelled
 * entry is a success, not an error. Imports are read-only, and a sale with a
 * live return cannot be cancelled until that return is cancelled or replaced.
 */
export async function voidEntry(
  db: Db,
  target: VoidTarget,
  id: string,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  if (target === 'sale') {
    const sale = await saleById(db, id)
    if (!sale) return { status: 'rejected', reason: 'entry not found' }
    if (sale.voided_at !== null) return { status: 'saved' }
    if (sale.source !== 'app') {
      return { status: 'rejected', reason: 'imported entries are read-only' }
    }
    if (await hasLiveReturns(db, id)) {
      return { status: 'rejected', reason: 'cannot cancel a sale that has a live return' }
    }
    await db.run(sql`UPDATE sales SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${id} AND voided_at IS NULL`)
    return { status: 'saved' }
  }

  const table = target === 'restock' ? 'restocks' : 'expenses'
  const row = (await db.all<{ voided_at: number | null; source?: string }>(sql`
    SELECT voided_at${target === 'expense' ? sql.raw(', source') : sql.raw('')} FROM ${sql.raw(table)} WHERE id = ${id}
  `))[0]
  if (!row) return { status: 'rejected', reason: 'entry not found' }
  if (row.voided_at !== null) return { status: 'saved' }
  if (target === 'expense' && row.source !== 'app') {
    return { status: 'rejected', reason: 'imported entries are read-only' }
  }
  await db.run(sql`UPDATE ${sql.raw(table)} SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${id} AND voided_at IS NULL`)
  return { status: 'saved' }
}

/**
 * Inserts a replacement and voids the original in one batch. The insert runs
 * first because the replace triggers require the original to still be live;
 * the batch keeps the pair atomic. Lines whose item matches the original keep
 * the original stock time so an unchanged line's position in stock history
 * does not move.
 */
export async function replaceSale(
  db: Db,
  input: ReplaceSaleInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const original = await saleById(db, input.replacesId)
  if (!original) return { status: 'rejected', reason: 'entry being corrected not found' }
  if (original.voided_at !== null) return { status: 'rejected', reason: 'cannot correct a cancelled entry' }
  if (original.source !== 'app') return { status: 'rejected', reason: 'imported entries are read-only' }
  if (await hasLiveReturns(db, input.replacesId)) {
    return { status: 'rejected', reason: 'cannot correct a sale that has a live return' }
  }

  const requestHash = await sha256Hex(canonicalJson({ ...input, id: undefined }))
  const originalStock = await originalStockTimes(db, 'sale_lines', input.replacesId)

  const itemIds: string[] = []
  const names: string[] = []
  for (const line of input.lines) {
    itemIds.push(await ensureItem(db, line.name))
    names.push(line.name.trim().replace(/\s+/g, ' '))
  }

  const stockByItem = new Map<string, number>()
  for (const itemId of itemIds) {
    stockByItem.set(itemId, originalStock.get(itemId) ?? stockTimeFor(input.day, now))
  }
  const costs = new Map<string, RestockCostSource>()
  for (const upTo of new Set(stockByItem.values())) {
    const groupItems = [...stockByItem.entries()]
      .filter(([, stockAt]) => stockAt === upTo)
      .map(([itemId]) => itemId)
    for (const [itemId, source] of await latestKnownCosts(db, groupItems, upTo)) {
      costs.set(itemId, source)
    }
  }

  try {
    await db.batch([
      db.insert(sales).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        source: 'app',
        kind: 'sale',
        day: input.day,
        replacesId: input.replacesId,
      }),
      ...input.lines.map((line, index) => {
        const itemId = itemIds[index] as string
        const source = costs.get(itemId)
        return db.insert(saleLines).values({
          saleId: input.id,
          lineNo: index + 1,
          itemId,
          description: names[index] as string,
          qty: line.qty,
          amountC: line.amountC,
          costC: source ? scaleLineCost(source.costC, line.qty, source.qty) : null,
          stockAt: stockByItem.get(itemId) as number,
          restock: false,
        })
      }),
      db.run(sql`UPDATE sales SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${input.replacesId} AND voided_at IS NULL`),
    ])
    return { status: 'saved' }
  } catch (error) {
    return classifyInsertError(db, input.id, requestHash, authorId, error)
  }
}

export async function replaceRestock(
  db: Db,
  input: ReplaceRestockInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const original = (await db.all<{ voided_at: number | null }>(sql`
    SELECT voided_at FROM restocks WHERE id = ${input.replacesId}
  `))[0]
  if (!original) return { status: 'rejected', reason: 'entry being corrected not found' }
  if (original.voided_at !== null) return { status: 'rejected', reason: 'cannot correct a cancelled entry' }

  const requestHash = await sha256Hex(canonicalJson({ ...input, id: undefined }))
  const originalStock = await originalStockTimes(db, 'restock_lines', input.replacesId)

  const itemIds: string[] = []
  for (const line of input.lines) {
    itemIds.push(await ensureItem(db, line.name))
  }

  try {
    await db.batch([
      db.insert(restocks).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        day: input.day,
        supplier: input.supplier ?? null,
        replacesId: input.replacesId,
      }),
      ...input.lines.map((line, index) => {
        const itemId = itemIds[index] as string
        return db.insert(restockLines).values({
          restockId: input.id,
          lineNo: index + 1,
          itemId,
          qty: line.qty,
          costC: line.costC,
          stockAt: originalStock.get(itemId) ?? stockTimeFor(input.day, now),
        })
      }),
      db.run(sql`UPDATE restocks SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${input.replacesId} AND voided_at IS NULL`),
    ])
    return { status: 'saved' }
  } catch (error) {
    const existing = await db
      .select({ requestHash: restocks.requestHash, createdBy: restocks.createdBy })
      .from(restocks)
      .where(sql`${restocks.id} = ${input.id}`)
    const row = existing[0]
    if (row && row.requestHash === requestHash && row.createdBy === authorId) {
      return { status: 'already-saved' }
    }
    if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
  }
}

export async function replaceExpense(
  db: Db,
  input: ReplaceExpenseInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const original = (await db.all<{ voided_at: number | null; source: string }>(sql`
    SELECT voided_at, source FROM expenses WHERE id = ${input.replacesId}
  `))[0]
  if (!original) return { status: 'rejected', reason: 'entry being corrected not found' }
  if (original.voided_at !== null) return { status: 'rejected', reason: 'cannot correct a cancelled entry' }
  if (original.source !== 'app') return { status: 'rejected', reason: 'imported entries are read-only' }

  const requestHash = await sha256Hex(canonicalJson({ ...input, id: undefined }))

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
        replacesId: input.replacesId,
      }),
      db.run(sql`UPDATE expenses SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${input.replacesId} AND voided_at IS NULL`),
    ])
    return { status: 'saved' }
  } catch (error) {
    const existing = await db
      .select({ requestHash: expenses.requestHash, createdBy: expenses.createdBy })
      .from(expenses)
      .where(sql`${expenses.id} = ${input.id}`)
    const row = existing[0]
    if (row && row.requestHash === requestHash && row.createdBy === authorId) {
      return { status: 'already-saved' }
    }
    if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
  }
}
