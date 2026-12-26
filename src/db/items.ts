import { eq } from 'drizzle-orm'
import { items } from './schema'
import type { Db } from './client'

export function itemKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Finds the item whose normalised name matches, or creates it. New names get
 * no price (profit stays honestly incomplete until a cost is known). The
 * caller batches this lookup before the entry's inserts, so a name that
 * already exists is reused rather than duplicated.
 */
export async function ensureItem(db: Db, name: string): Promise<string> {
  const trimmed = name.trim().replace(/\s+/g, ' ')
  const nameKey = itemKey(trimmed)

  const existing = await db.select({ id: items.id }).from(items).where(eq(items.nameKey, nameKey))
  const found = existing[0]
  if (found) return found.id

  const id = crypto.randomUUID()
  try {
    await db.insert(items).values({ id, name: trimmed, nameKey })
    return id
  } catch {
    // A concurrent insert won the unique name_key; reuse its row.
    const raced = await db.select({ id: items.id }).from(items).where(eq(items.nameKey, nameKey))
    const winner = raced[0]
    if (winner) return winner.id
    throw new Error(`Could not create item "${trimmed}"`)
  }
}

export async function listItems(db: Db): Promise<{ id: string; name: string; priceC: number | null }[]> {
  return db
    .select({ id: items.id, name: items.name, priceC: items.priceC })
    .from(items)
    .where(eq(items.active, true))
    .orderBy(items.name)
}
