import { startOfManilaDay } from '@/domain/day'
import { DatabaseSync } from 'node:sqlite'
import { localD1Path } from './session'

/**
 * Direct writes into the local preview D1 (the same sqlite the worker uses),
 * so e2e tests control exactly which entries exist before the page loads.
 */
export function resetEntries(): void {
  const db = new DatabaseSync(localD1Path())
  for (const table of ['stock_counts', 'sale_lines', 'sales', 'restock_lines', 'restocks', 'expenses', 'items']) {
    db.prepare(`DELETE FROM ${table}`).run()
  }
}

/**
 * A live count for an item midway through the given day, with the item row
 * it needs: app counts are always saved at submission time, so a count on
 * a past day can only exist as seeded history. The item id is derived from
 * the name so repeated calls for one name share the row.
 */
export function seedStockCount(name: string, qty: number, day: string, userId = "e2e-user"): void {
  const db = new DatabaseSync(localD1Path())
  const nameKey = name.trim().replace(/\s+/g, " ").toLowerCase()
  const itemId = `seed-item-${nameKey.replace(/\W+/g, "-")}`
  db.prepare(
    'INSERT OR IGNORE INTO items (id, name, name_key, price_c, active) VALUES (?1, ?2, ?3, NULL, 1)',
  ).run(itemId, name.trim().replace(/\s+/g, " "), nameKey)
  const countedAt = startOfManilaDay(day) + 6 * 60 * 60 * 1000
  db.prepare(
    `INSERT INTO stock_counts (id, request_hash, created_by, created_at, voided_at, voided_by, item_id, qty, counted_at)
     VALUES (?1, 'seed', ?2, ?3, NULL, NULL, ?4, ?5, ?3)`,
  ).run(`seed-count-${itemId}-${qty}`, userId, countedAt, itemId, qty)
}

export function seedImportedSale(description: string, day = "2026-08-12"): void {
  const db = new DatabaseSync(localD1Path())
  const now = Date.now()
  db.prepare(
    `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
     VALUES (?1, NULL, NULL, ?2, NULL, NULL, 'import', 'sale', ?3)`,
  ).run('seed-import-sale', now, day)
  db.prepare(
    `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, cost_c, stock_at, restock)
     VALUES (?1, 1, NULL, ?2, NULL, 1300, NULL, NULL, 0)`,
  ).run('seed-import-sale', description)
}

export function seedSales(count: number, day = '2026-12-26'): void {
  const db = new DatabaseSync(localD1Path())
  const now = Date.now()
  for (let index = 1; index <= count; index += 1) {
    db.prepare(
      `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
       VALUES (?1, NULL, NULL, ?2, NULL, NULL, 'import', 'sale', ?3)`,
    ).run(`seed-sale-${index}`, now + index, day)
    db.prepare(
      `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, cost_c, stock_at, restock)
       VALUES (?1, 1, NULL, ?2, NULL, ?3, NULL, NULL, 0)`,
    ).run(`seed-sale-${index}`, `Seeded item ${index}`, index * 100)
  }
}
