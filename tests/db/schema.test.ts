import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { items } from '@/db/schema'
import { setupDatabase } from './setup-db'

await setupDatabase()

const now = 1_700_000_000_000
const user = 'user-1'

async function resetDatabase() {
  for (const table of ['sale_lines', 'restock_lines', 'stock_counts', 'restocks', 'expenses', 'sales', 'items', 'verification', 'account', 'session', 'user']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

beforeEach(async () => {
  await resetDatabase()
})

async function seedUser(id = user) {
  await env.DB.prepare(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
     VALUES (?1, ?2, ?3, 1, ?4, ?4)`,
  )
    .bind(id, 'Test User', `${id}@example.com`, now)
    .run()
}

async function seedItem(id = 'item-1') {
  await env.DB.prepare(`INSERT INTO items (id, name, name_key, active) VALUES (?1, ?2, ?3, 1)`)
    .bind(id, 'Test Item', id)
    .run()
}

async function seedSale(
  id: string,
  opts: { source?: string; kind?: string; day?: string; replacesId?: string | null } = {},
) {
  const source = opts.source ?? 'app'
  await env.DB.prepare(
    `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day, replaces_id)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(
      id,
      source === 'app' ? `hash-${id}` : null,
      source === 'app' ? user : null,
      now,
      source,
      opts.kind ?? 'sale',
      opts.day ?? '2026-08-12',
      opts.replacesId ?? null,
    )
    .run()
}

async function seedSaleLine(saleId: string, opts: { lineNo?: number; amount?: number; qty?: number | null; stockAt?: number | null; itemId?: string | null; returnOf?: number | null; sourceRow?: number | null } = {}) {
  const result = await env.DB.prepare(
    `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at, return_of, source_row)
     VALUES (?1, ?2, ?3, 'Test Item', ?4, ?5, ?6, ?7, ?8) RETURNING id`,
  )
    .bind(
      saleId,
      opts.lineNo ?? 1,
      opts.itemId === undefined ? 'item-1' : opts.itemId,
      opts.qty === undefined ? 1 : opts.qty,
      opts.amount ?? 1000,
      opts.stockAt === undefined ? now : opts.stockAt,
      opts.returnOf ?? null,
      opts.sourceRow ?? null,
    )
    .first<{ id: number }>()
  return result!.id
}

describe('schema and migrations', () => {
  test('a batch commits all rows', async () => {
    await seedUser()
    const db = getDb(env.DB)
    await db.batch([
      db.insert(items).values({ id: 'item-a', name: 'A', nameKey: 'a' }),
      db.insert(items).values({ id: 'item-b', name: 'B', nameKey: 'b' }),
    ])
    const rows = await env.DB.prepare('SELECT id FROM items ORDER BY id').all<{ id: string }>()
    expect(rows.results.map((r) => r.id)).toEqual(['item-a', 'item-b'])
  })

  test('a batch whose last line breaks a CHECK leaves no rows', async () => {
    await seedUser()
    const db = getDb(env.DB)
    await expect(
      db.batch([
        db.insert(items).values({ id: 'item-ok', name: 'OK', nameKey: 'ok' }),
        db.insert(items).values({ id: 'item-bad', name: 'Bad', nameKey: 'bad', priceC: -1 }),
      ]),
    ).rejects.toThrow()
    const rows = await env.DB.prepare('SELECT id FROM items').all<{ id: string }>()
    expect(rows.results).toEqual([])
  })

  test('foreign keys are enforced', async () => {
    await seedUser()
    await expect(seedSale('orphan-sale', { source: 'app' })).resolves.toBeUndefined()
    // Promise resolves because seedSale inserts a valid user; use a direct invalid FK instead.
    await expect(
      env.DB.prepare(
        `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day)
         VALUES ('bad-user', 'hash', 'missing-user', ?1, 'app', 'sale', '2026-08-12')`,
      )
        .bind(now)
        .run(),
    ).rejects.toThrow()
    await expect(
      env.DB.prepare(
        `INSERT INTO sale_lines (sale_id, line_no, description, amount_c, qty, item_id, stock_at)
         VALUES ('missing-sale', 1, 'x', 100, 1, 'item-1', ?1)`,
      )
        .bind(now)
        .run(),
    ).rejects.toThrow()
  })

  test('trigger 1: app sale lines need item, quantity and stock_at', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1')
    await expect(
      seedSaleLine('sale-1', { itemId: null }),
    ).rejects.toThrow(/app sale line requires item, quantity and stock time/)
    await expect(
      env.DB.prepare(
        `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at)
         VALUES ('sale-1', 1, 'item-1', 'x', NULL, 100, ?1)`,
      )
        .bind(now)
        .run(),
    ).rejects.toThrow(/app sale line requires item, quantity and stock time/)
    await expect(
      env.DB.prepare(
        `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at)
         VALUES ('sale-1', 1, 'item-1', 'x', 1, 100, NULL)`,
      ).run(),
    ).rejects.toThrow(/app sale line requires item, quantity and stock time/)
  })

  test('trigger 2: returns are capped and cannot reference invalid lines', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1')
    const lineId = await seedSaleLine('sale-1', { qty: 2, amount: 1000 })
    await seedSale('return-1', { kind: 'return', day: '2026-08-13' })
    await seedSaleLine('return-1', { qty: 2, amount: 1000, returnOf: lineId })
    await seedSale('return-2', { kind: 'return', day: '2026-08-13' })
    await expect(
      seedSaleLine('return-2', { qty: 1, amount: 500, returnOf: lineId }),
    ).rejects.toThrow(/return quantity exceeds live returnable quantity/)

    await seedSale('return-3', { kind: 'return', day: '2026-08-13' })
    await expect(
      seedSaleLine('return-3', { qty: 0.5, amount: 500, returnOf: lineId }),
    ).rejects.toThrow()

    // Amount cap: fresh sale qty 5 amount 1000, refund 1001 exceeds.
    await seedSale('sale-2')
    const line2 = await seedSaleLine('sale-2', { qty: 5, amount: 1000, lineNo: 1 })
    await seedSale('return-4', { kind: 'return', day: '2026-08-13' })
    await expect(
      seedSaleLine('return-4', { qty: 1, amount: 1001, returnOf: line2 }),
    ).rejects.toThrow(/return refund exceeds live returnable amount/)

    // Return of a return line is refused.
    await seedSale('sale-3')
    const line3 = await seedSaleLine('sale-3', { qty: 1, amount: 100 })
    await seedSale('return-5', { kind: 'return', day: '2026-08-13' })
    const returnLine = await seedSaleLine('return-5', { qty: 1, amount: 100, returnOf: line3 })
    await seedSale('return-6', { kind: 'return', day: '2026-08-14' })
    await expect(
      seedSaleLine('return-6', { qty: 1, amount: 100, returnOf: returnLine }),
    ).rejects.toThrow(/cannot return a return line/)

    // Imported sale lines cannot be returned as linked returns.
    await seedSale('import-sale', { source: 'import' })
    const importedLine = await seedSaleLine('import-sale', { qty: null, stockAt: null, sourceRow: 10 })
    await seedSale('return-7', { kind: 'return', day: '2026-08-14' })
    await expect(
      seedSaleLine('return-7', { qty: 1, amount: 100, returnOf: importedLine }),
    ).rejects.toThrow(/cannot link a return to an imported sale/)

    // Voided original is refused.
    await seedSale('sale-void')
    const voidLine = await seedSaleLine('sale-void', { qty: 1, amount: 100 })
    await env.DB.prepare(`UPDATE sales SET voided_at = ?1, voided_by = ?2 WHERE id = 'sale-void'`)
      .bind(now, user)
      .run()
    await seedSale('return-8', { kind: 'return', day: '2026-08-14' })
    await expect(
      seedSaleLine('return-8', { qty: 1, amount: 100, returnOf: voidLine }),
    ).rejects.toThrow(/cannot return a line from a voided sale/)
  })

  test('trigger 2: replacing a return excludes the replaced return from the cap', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-r')
    const lineId = await seedSaleLine('sale-r', { qty: 1, amount: 1000 })
    await seedSale('return-old', { kind: 'return' })
    await seedSaleLine('return-old', { qty: 1, amount: 1000, returnOf: lineId })
    await seedSale('return-new', { kind: 'return', replacesId: 'return-old' })
    await expect(
      seedSaleLine('return-new', { qty: 1, amount: 1000, returnOf: lineId }),
    ).resolves.toBeGreaterThan(0)
  })

  test('trigger 3: replacements require a live app original without live returns', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-a')
    await seedSale('sale-a-void')
    await env.DB.prepare(`UPDATE sales SET voided_at = ?1, voided_by = ?2 WHERE id = 'sale-a-void'`)
      .bind(now, user)
      .run()
    await expect(
      env.DB.prepare(
        `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day, replaces_id)
         VALUES ('replace-1', 'hash', ?1, ?2, 'app', 'sale', '2026-08-12', 'sale-a-void')`,
      )
        .bind(user, now)
        .run(),
    ).rejects.toThrow(/cannot replace a voided sale/)

    await seedSale('import-sale', { source: 'import' })
    await expect(
      env.DB.prepare(
        `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day, replaces_id)
         VALUES ('replace-2', 'hash', ?1, ?2, 'app', 'sale', '2026-08-12', 'import-sale')`,
      )
        .bind(user, now)
        .run(),
    ).rejects.toThrow(/cannot replace an imported sale/)

    const line = await seedSaleLine('sale-a', { qty: 1, amount: 100 })
    await seedSale('sale-with-return', { kind: 'return' })
    await seedSaleLine('sale-with-return', { qty: 1, amount: 100, returnOf: line })
    await expect(
      env.DB.prepare(
        `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day, replaces_id)
         VALUES ('replace-3', 'hash', ?1, ?2, 'app', 'sale', '2026-08-12', 'sale-a')`,
      )
        .bind(user, now)
        .run(),
    ).rejects.toThrow(/cannot replace a sale that has live returns/)
  })

  test('checks reject invalid source/author and amount values', async () => {
    await seedUser()
    await expect(
      env.DB.prepare(
        `INSERT INTO sales (id, request_hash, created_by, created_at, source, kind, day)
         VALUES ('bad-import', 'hash', ?1, ?2, 'import', 'sale', '2026-08-12')`,
      )
        .bind(user, now)
        .run(),
    ).rejects.toThrow()
    await seedItem()
    await seedSale('sale-check')
    await expect(
      seedSaleLine('sale-check', { amount: -1 }),
    ).rejects.toThrow()
    await expect(
      env.DB.prepare(
        `INSERT INTO stock_counts (id, request_hash, created_by, created_at, item_id, qty, counted_at)
         VALUES ('c1', 'hash', ?1, ?2, 'item-1', -1, ?2)`,
      )
        .bind(user, now)
        .run(),
    ).rejects.toThrow()
  })
})
