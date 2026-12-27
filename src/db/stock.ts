import { eq, sql } from 'drizzle-orm'
import { endOfManilaDay, manilaDayOf, startOfManilaDay } from '@/domain/day'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import type { ItemPriceInput, StockCountInput } from '@/domain/schemas'
import { ensureItem, listItems } from './items'
import { items, stockCounts } from './schema'
import type { Db } from './client'
import type { SaveResult } from './sales'

export interface GoverningCount {
  id: string
  qty: number
  countedAt: number
  countedBy: string
}

export interface StockRow {
  id: string
  name: string
  priceC: number | null
  count: GoverningCount | null
  stock: number | null
}

export interface ItemWithCount {
  id: string
  name: string
  priceC: number | null
  lastCount: { day: string; qty: number } | null
}

export async function stockCountRequestHash(input: StockCountInput): Promise<string> {
  return sha256Hex(canonicalJson({ name: input.name, qty: input.qty }))
}

/**
 * Saves a stock count with the same id and request-hash semantics as the
 * other entries: retrying the same draft is "already-saved", the same id
 * with different content is a conflict. A count records the moment it was
 * submitted (counted_at is now); backdated counts do not exist.
 */
export async function saveStockCount(
  db: Db,
  input: StockCountInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const requestHash = await stockCountRequestHash(input)
  const itemId = await ensureItem(db, input.name)

  try {
    await db.batch([
      db.insert(stockCounts).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        itemId,
        qty: input.qty,
        countedAt: now,
      }),
    ])
    return { status: 'saved' }
  } catch (error) {
    const existing = await db
      .select({ requestHash: stockCounts.requestHash, createdBy: stockCounts.createdBy })
      .from(stockCounts)
      .where(sql`${stockCounts.id} = ${input.id}`)
    const row = existing[0]
    if (row && row.requestHash === requestHash && row.createdBy === authorId) {
      return { status: 'already-saved' }
    }
    if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Cancels a count with one guarded update; cancelling twice is a success.
 * Stock is always recomputed from history, so this never touches numbers.
 */
export async function voidStockCount(
  db: Db,
  id: string,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const row = (await db.all<{ voided_at: number | null }>(sql`
    SELECT voided_at FROM stock_counts WHERE id = ${id}
  `))[0]
  if (!row) return { status: 'rejected', reason: 'count not found' }
  if (row.voided_at !== null) return { status: 'saved' }
  await db.run(sql`UPDATE stock_counts SET voided_at = ${now}, voided_by = ${authorId} WHERE id = ${id} AND voided_at IS NULL`)
  return { status: 'saved' }
}

export async function setItemPrice(db: Db, input: ItemPriceInput): Promise<SaveResult> {
  const existing = await db.select({ id: items.id }).from(items).where(eq(items.id, input.id))
  if (!existing[0]) return { status: 'rejected', reason: 'item not found' }
  await db.update(items).set({ priceC: input.priceC }).where(eq(items.id, input.id))
  return { status: 'saved' }
}

/**
 * The latest live count per item: the one every later movement is measured
 * against. Ties on counted_at fall back to insert order (rowid).
 */
export async function latestLiveCounts(db: Db): Promise<Map<string, GoverningCount>> {
  const rows = await db.all<{
    item_id: string
    id: string
    qty: number
    counted_at: number
    counted_by: string
  }>(sql`
    SELECT item_id, id, qty, counted_at, counted_by
    FROM (
      SELECT c.item_id, c.id, c.qty, c.counted_at, u.name AS counted_by,
             ROW_NUMBER() OVER (PARTITION BY c.item_id ORDER BY c.counted_at DESC, c.rowid DESC) AS rn
      FROM stock_counts c JOIN user u ON u.id = c.created_by
      WHERE c.voided_at IS NULL
    )
    WHERE rn = 1
  `)
  return new Map(
    rows.map((row) => [
      row.item_id,
      { id: row.id, qty: row.qty, countedAt: row.counted_at, countedBy: row.counted_by },
    ]),
  )
}

/**
 * Net stock movement after each item's governing count: restocks add, sales
 * subtract, resalable returns add back, damaged returns and movements already
 * inside the count add nothing. Imported lines have no stock time and never
 * appear.
 */
export async function movementsAfterCounts(db: Db): Promise<Map<string, number>> {
  const rows = await db.all<{ item_id: string; delta: number }>(sql`
    SELECT m.item_id, SUM(m.delta) AS delta
    FROM (
      SELECT l.item_id AS item_id, l.stock_at AS stock_at,
             CASE WHEN s.kind = 'sale' THEN -l.qty WHEN l.restock = 1 THEN l.qty ELSE 0 END AS delta
      FROM sale_lines l
      JOIN sales s ON s.id = l.sale_id
      WHERE s.voided_at IS NULL AND s.source = 'app' AND l.item_id IS NOT NULL AND l.stock_at IS NOT NULL
      UNION ALL
      SELECT r.item_id, r.stock_at, r.qty
      FROM restock_lines r
      JOIN restocks k ON k.id = r.restock_id
      WHERE k.voided_at IS NULL
    ) m
    JOIN (
      SELECT item_id, MAX(counted_at) AS counted_at
      FROM stock_counts WHERE voided_at IS NULL GROUP BY item_id
    ) c ON c.item_id = m.item_id AND m.stock_at > c.counted_at
    GROUP BY m.item_id
  `)
  return new Map(rows.map((row) => [row.item_id, row.delta]))
}

export async function getStock(db: Db): Promise<StockRow[]> {
  const [itemRows, counts, movements] = await Promise.all([
    listItems(db),
    latestLiveCounts(db),
    movementsAfterCounts(db),
  ])
  return itemRows.map((item) => {
    const count = counts.get(item.id) ?? null
    if (!count) return { ...item, count: null, stock: null }
    return { ...item, count, stock: count.qty + (movements.get(item.id) ?? 0) }
  })
}

/**
 * Items with the day of their latest live count, so the entry forms know
 * when a backdated date needs the before/after-count question.
 */
export async function listItemsWithCount(db: Db): Promise<ItemWithCount[]> {
  const [itemRows, counts] = await Promise.all([listItems(db), latestLiveCounts(db)])
  return itemRows.map((item) => {
    const count = counts.get(item.id)
    return { ...item, lastCount: count ? { day: manilaDayOf(count.countedAt), qty: count.qty } : null }
  })
}

/**
 * The stock time of every line of an entry being saved. Today's entries keep
 * their submission time; backdated entries sit at the end of their day
 * unless the author says they happened before that day's count, in which
 * case the line moves to one millisecond before the count so the count
 * already includes it.
 */
export async function countAwareStockTimes(
  db: Db,
  itemIds: string[],
  day: string,
  now: number,
  relation: 'before' | 'after' | undefined,
): Promise<Map<string, number>> {
  const isToday = day === manilaDayOf(now)
  const endOfDay = endOfManilaDay(day)
  const uniqueIds = [...new Set(itemIds)]
  if (isToday || relation !== 'before' || uniqueIds.length === 0) {
    const fallback = isToday ? now : endOfDay
    return new Map(uniqueIds.map((id) => [id, fallback]))
  }

  const idList = sql.join(
    uniqueIds.map((id) => sql`${id}`),
    sql`, `,
  )
  const rows = await db.all<{ item_id: string; counted_at: number }>(sql`
    SELECT item_id, MAX(counted_at) AS counted_at
    FROM stock_counts
    WHERE voided_at IS NULL
      AND counted_at >= ${startOfManilaDay(day)}
      AND counted_at <= ${endOfDay}
      AND item_id IN (${idList})
    GROUP BY item_id
  `)
  const times = new Map(uniqueIds.map((id) => [id, endOfDay]))
  for (const row of rows) times.set(row.item_id, row.counted_at - 1)
  return times
}
