import { sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import { scaleLineCost } from '@/domain/profit'
import type { SaleInput } from '@/domain/schemas'
import { ensureItem } from './items'
import { countAwareStockTimes } from './stock'
import { saleLines, sales } from './schema'
import type { Db } from './client'

export type SaveResult =
  | { status: 'saved' }
  | { status: 'already-saved' }
  | { status: 'conflict'; reason: string }
  | { status: 'rejected'; reason: string }

export async function saleRequestHash(input: SaleInput): Promise<string> {
  return sha256Hex(canonicalJson({ day: input.day, lines: input.lines }))
}

interface KnownCostRow {
  item_id: string
  cost_c: number
  qty: number
  stock_at: number
}

export interface RestockCostSource {
  costC: number
  qty: number
}

export async function latestKnownCosts(
  db: Db,
  itemIds: string[],
  upTo: number,
): Promise<Map<string, RestockCostSource>> {
  if (itemIds.length === 0) return new Map()
  const idList = sql.join(
    itemIds.map((id) => sql`${id}`),
    sql`, `,
  )
  const rows = await db.all<KnownCostRow>(sql`
    SELECT rl.item_id, rl.cost_c, rl.qty, rl.stock_at
    FROM restock_lines rl
    JOIN restocks r ON r.id = rl.restock_id
    WHERE r.voided_at IS NULL
      AND rl.cost_c IS NOT NULL
      AND rl.stock_at <= ${upTo}
      AND rl.item_id IN (${idList})
    ORDER BY rl.stock_at DESC
  `)
  const costs = new Map<string, RestockCostSource>()
  for (const row of rows) {
    if (!costs.has(row.item_id)) costs.set(row.item_id, { costC: row.cost_c, qty: row.qty })
  }
  return costs
}

/**
 * Saves a sale as one batch of plain inserts. The id comes from the client
 * draft and the request hash from the canonical payload, so submitting the
 * same draft twice yields "already-saved" instead of a second sale; the same
 * id with different content is a conflict. Cost is copied at save time from
 * the latest live restock line at or before the sale's stock time and is
 * never rewritten afterwards.
 */
export async function saveSale(
  db: Db,
  input: SaleInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const requestHash = await saleRequestHash(input)
  const itemIds: string[] = []
  const resolvedNames: string[] = []
  for (const line of input.lines) {
    const itemId = await ensureItem(db, line.name)
    itemIds.push(itemId)
    resolvedNames.push(line.name.trim().replace(/\s+/g, ' '))
  }
  const stockByItem = await countAwareStockTimes(db, itemIds, input.day, now, input.countRelation)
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
      }),
      ...input.lines.map((line, index) => {
        const itemId = itemIds[index] as string
        const source = costs.get(itemId)
        return db.insert(saleLines).values({
          saleId: input.id,
          lineNo: index + 1,
          itemId,
          description: resolvedNames[index] as string,
          qty: line.qty,
          amountC: line.amountC,
          costC: source ? scaleLineCost(source.costC, line.qty, source.qty) : null,
          stockAt: stockByItem.get(itemId) as number,
          restock: false,
        })
      }),
    ])
    return { status: 'saved' }
  } catch (error) {
    return classifyInsertError(db, input.id, requestHash, authorId, error)
  }
}

export async function classifyInsertError(
  db: Db,
  id: string,
  requestHash: string,
  authorId: string,
  error: unknown,
): Promise<SaveResult> {
  const existing = await db
    .select({ requestHash: sales.requestHash, createdBy: sales.createdBy })
    .from(sales)
    .where(sql`${sales.id} = ${id}`)
  const row = existing[0]
  if (row && row.requestHash === requestHash && row.createdBy === authorId) {
    return { status: 'already-saved' }
  }
  if (row) return { status: 'conflict', reason: 'This entry id already exists with different content' }
  return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) }
}
