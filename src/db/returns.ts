import { sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '@/domain/hash'
import { trimmedName } from '@/domain/names'
import { scaleLineCost } from '@/domain/profit'
import type { ReturnInput } from '@/domain/schemas'
import { classifyDraftInsertError, type SaveResult } from './draft'
import { ensureItem } from './items'
import { countAwareStockTimes } from './stock'
import { saleLines, sales } from './schema'
import type { Db } from './client'

interface OriginalSaleRow {
  id: string
  kind: string
  source: string
  day: string
  voided_at: number | null
}

interface OriginalLineRow {
  id: number
  item_id: string | null
  description: string
  qty: number | null
  amount_c: number
  cost_c: number | null
}

interface ReturnedSoFarRow {
  return_of: number
  qty: number
  amount_c: number
  cost_c: number | null
}

async function returnedSoFar(db: Db, saleId: string): Promise<Map<number, ReturnedSoFarRow>> {
  const rows = await db.all<ReturnedSoFarRow>(sql`
    SELECT l.return_of, SUM(l.qty) AS qty, SUM(l.amount_c) AS amount_c, SUM(l.cost_c) AS cost_c
    FROM sale_lines l
    JOIN sales s ON s.id = l.sale_id
    WHERE l.return_of IN (SELECT id FROM sale_lines WHERE sale_id = ${saleId})
      AND s.kind = 'return' AND s.voided_at IS NULL
    GROUP BY l.return_of
  `)
  return new Map(rows.map((row) => [row.return_of, row]))
}

/**
 * Saves a return as its own record on the refund day. Linked returns (of an
 * app sale) carry proportional cost from the original line, with the final
 * return of a line taking the rounding remainder so live returned cost never
 * exceeds the original; damaged returns cost 0 and never restock; unlinked
 * returns (the only kind possible for imported sales) keep cost unknown
 * unless the user enters one. Trigger sale_lines_return_guard is the
 * last-line cap on quantity and refund.
 */
export async function saveReturn(
  db: Db,
  input: ReturnInput,
  authorId: string,
  now: number = Date.now(),
): Promise<SaveResult> {
  const requestHash = await sha256Hex(canonicalJson(input))

  interface NewLine {
    itemId: string | null
    description: string
    qty: number
    amountC: number
    costC: number | null
    returnOf: number | null
  }
  const newLines: NewLine[] = []

  if (input.saleId !== undefined) {
    const original = (await db.all<OriginalSaleRow>(sql`
      SELECT id, kind, source, day, voided_at FROM sales WHERE id = ${input.saleId}
    `))[0]
    if (!original) return { status: 'rejected', reason: 'sale being returned not found' }
    if (original.voided_at !== null) {
      return { status: 'rejected', reason: 'cannot return a voided sale' }
    }
    if (original.kind !== 'sale') {
      return { status: 'rejected', reason: 'a return cannot be returned' }
    }
    if (original.source !== 'app') {
      return { status: 'rejected', reason: 'imported sales can only be returned unlinked' }
    }

    const originalLines = await db.all<OriginalLineRow>(sql`
      SELECT id, item_id, description, qty, amount_c, cost_c
      FROM sale_lines WHERE sale_id = ${input.saleId}
    `)
    const byId = new Map(originalLines.map((line) => [String(line.id), line]))
    const soFar = await returnedSoFar(db, input.saleId)

    for (const line of input.lines) {
      if (!('saleLineId' in line)) continue
      const originalLine = byId.get(line.saleLineId)
      if (!originalLine || originalLine.qty === null) {
        return { status: 'rejected', reason: `original line ${line.saleLineId} not found` }
      }
      let costC: number | null
      if (!input.resalable) {
        costC = 0
      } else if (originalLine.cost_c === null) {
        costC = null
      } else {
        const already = soFar.get(originalLine.id)
        const returnedQty = (already?.qty ?? 0) + line.qty
        if (returnedQty >= originalLine.qty) {
          costC = originalLine.cost_c - (already?.cost_c ?? 0)
        } else {
          costC = scaleLineCost(originalLine.cost_c, line.qty, originalLine.qty)
        }
      }
      newLines.push({
        itemId: originalLine.item_id,
        description: originalLine.description,
        qty: line.qty,
        amountC: line.amountC,
        costC,
        returnOf: originalLine.id,
      })
    }
  } else {
    for (const line of input.lines) {
      if (!('name' in line)) continue
      newLines.push({
        itemId: await ensureItem(db, line.name),
        description: trimmedName(line.name),
        qty: line.qty,
        amountC: line.amountC,
        costC: input.resalable ? (line.costC ?? null) : 0,
        returnOf: null,
      })
    }
  }

  const stockByItem = await countAwareStockTimes(
    db,
    [...new Set(newLines.map((line) => line.itemId).filter((id): id is string => id !== null))],
    input.day,
    now,
    input.countRelation,
  )

  try {
    await db.batch([
      db.insert(sales).values({
        id: input.id,
        requestHash,
        createdBy: authorId,
        createdAt: now,
        source: 'app',
        kind: 'return',
        day: input.day,
      }),
      ...newLines.map((line, index) =>
        db.insert(saleLines).values({
          saleId: input.id,
          lineNo: index + 1,
          itemId: line.itemId,
          description: line.description,
          qty: line.qty,
          amountC: line.amountC,
          costC: line.costC,
          stockAt: stockByItem.get(line.itemId as string) as number,
          restock: input.resalable,
          returnOf: line.returnOf,
        }),
      ),
    ])
    return { status: 'saved' }
  } catch (error) {
    return classifyDraftInsertError(db, sales, input.id, requestHash, authorId, error)
  }
}
