import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { ensureItem, listItems } from '@/db/items'
import { itemKey } from '@/domain/schemas'
import { saveSale } from '@/db/sales'
import { countAwareStockTimes } from '@/db/stock'
import { saveRestock } from '@/db/restocks'
import { decodeCursor, encodeCursor, listTransactions } from '@/db/transactions'
import { endOfManilaDay, manilaDayOf } from '@/domain/day'
import { setupDatabase } from './setup-db'

await setupDatabase()

const user = 'user-1'
const now = Date.UTC(2026, 11, 26, 10, 0, 0)

async function resetDatabase() {
  for (const table of ['sale_lines', 'restock_lines', 'stock_counts', 'restocks', 'expenses', 'sales', 'items', 'verification', 'account', 'session', 'user']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

async function seedUser(id = user) {
  await env.DB.prepare(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
     VALUES (?1, ?2, ?3, 1, ?4, ?4)`,
  )
    .bind(id, 'Test User', `${id}@example.com`, now)
    .run()
}

beforeEach(async () => {
  await resetDatabase()
  await seedUser()
})

describe('ensureItem', () => {
  test('creates on first use and reuses afterwards regardless of case and spacing', async () => {
    const db = getDb(env.DB)
    const first = await ensureItem(db, 'Bracelet')
    const again = await ensureItem(db, '  bracelet ')
    expect(again).toBe(first)
    expect(itemKey('Bracelet  13')).toBe('bracelet 13')

    const items = await listItems(db)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: first, name: 'Bracelet', priceC: null })
  })
})

describe('countAwareStockTimes', () => {
  test("today's entry uses submission time, backdated uses end of that day", async () => {
    const db = getDb(env.DB)
    const today = manilaDayOf(now)
    const times = await countAwareStockTimes(db, ['item-1'], today, now, undefined)
    expect(times.get('item-1')).toBe(now)
    const backdated = await countAwareStockTimes(db, ['item-1'], '2026-08-12', now, undefined)
    expect(backdated.get('item-1')).toBe(endOfManilaDay('2026-08-12'))
  })
})

describe('saveSale', () => {
  const input = {
    id: 'sale-1',
    day: manilaDayOf(now),
    lines: [
      { name: 'Sheets', qty: 2, amountC: 1200 },
      { name: 'Bracelet', qty: 1, amountC: 1300 },
    ],
  }

  test('saves a sale and its lines with restock cost scaled by quantity', async () => {
    const db = getDb(env.DB)
    await saveRestock(db, {
      id: 'restock-1',
      day: manilaDayOf(now - 1000),
      supplier: 'Supplier',
      lines: [{ name: 'Sheets', qty: 10, costC: 5000 }],
    }, user, now - 1000)

    const result = await saveSale(db, input, user, now)
    expect(result).toEqual({ status: 'saved' })

    const sale = await env.DB.prepare('SELECT id, kind, day, source, request_hash FROM sales').first()
    expect(sale).toMatchObject({ id: 'sale-1', kind: 'sale', day: input.day, source: 'app' })
    const lines = await env.DB.prepare(
      'SELECT line_no, description, qty, amount_c, cost_c, stock_at FROM sale_lines ORDER BY line_no',
    ).all()
    expect(lines.results).toEqual([
      { line_no: 1, description: 'Sheets', qty: 2, amount_c: 1200, cost_c: 1000, stock_at: now },
      { line_no: 2, description: 'Bracelet', qty: 1, amount_c: 1300, cost_c: null, stock_at: now },
    ])
  })

  test('resubmitting the same draft is already-saved, not a duplicate', async () => {
    const db = getDb(env.DB)
    await saveSale(db, input, user, now)
    const retry = await saveSale(db, input, user, now + 5000)
    expect(retry).toEqual({ status: 'already-saved' })

    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM sales').first<{ n: number }>()
    expect(count?.n).toBe(1)
  })

  test('the same id with different content is a conflict', async () => {
    const db = getDb(env.DB)
    await saveSale(db, input, user, now)
    const changed = await saveSale(
      db,
      { ...input, lines: [{ name: 'Sheets', qty: 2, amountC: 9999 }] },
      user,
      now,
    )
    expect(changed).toMatchObject({ status: 'conflict' })
  })

  test('a rejected insert changes nothing', async () => {
    const db = getDb(env.DB)
    const rejected = await saveSale(
      db,
      { id: 'sale-bad', day: '2026-08-12', lines: [{ name: 'Sheets', qty: 0, amountC: 100 }] },
      user,
      now,
    )
    expect(rejected).toMatchObject({ status: 'rejected' })
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM sales').first<{ n: number }>()
    expect(count?.n).toBe(0)
  })

  test('the same draft saved by another author is a conflict', async () => {
    const db = getDb(env.DB)
    await seedUser('user-2')
    await saveSale(db, input, user, now)
    const other = await saveSale(db, input, 'user-2', now)
    expect(other).toMatchObject({ status: 'conflict' })
  })
})

describe('saveRestock', () => {
  test('saves a restock and retries are idempotent', async () => {
    const db = getDb(env.DB)
    const input = {
      id: 'restock-1',
      day: manilaDayOf(now),
      supplier: 'Supplier Co',
      lines: [{ name: 'Sheets', qty: 10, costC: 5000 }],
    }
    expect(await saveRestock(db, input, user, now)).toEqual({ status: 'saved' })
    expect(await saveRestock(db, input, user, now + 1000)).toEqual({ status: 'already-saved' })

    const restock = await env.DB.prepare('SELECT id, supplier, day FROM restocks').first()
    expect(restock).toMatchObject({ id: 'restock-1', supplier: 'Supplier Co' })
    const lines = await env.DB.prepare('SELECT qty, cost_c FROM restock_lines').all()
    expect(lines.results).toEqual([{ qty: 10, cost_c: 5000 }])
  })

  test('cost may be unknown and later restocks do not rewrite old sale costs', async () => {
    const db = getDb(env.DB)
    await saveRestock(db, {
      id: 'restock-1',
      day: manilaDayOf(now),
      lines: [{ name: 'Sheets', qty: 5, costC: null }],
    }, user, now)
    await saveSale(db, {
      id: 'sale-1',
      day: manilaDayOf(now),
      lines: [{ name: 'Sheets', qty: 1, amountC: 1500 }],
    }, user, now + 1000)
    await saveRestock(db, {
      id: 'restock-2',
      day: manilaDayOf(now),
      lines: [{ name: 'Sheets', qty: 5, costC: 9000 }],
    }, user, now + 2000)

    const line = await env.DB.prepare('SELECT cost_c FROM sale_lines WHERE sale_id = ?1')
      .bind('sale-1')
      .first<{ cost_c: number | null }>()
    expect(line).toMatchObject({ cost_c: null })
  })
})

describe('listTransactions', () => {
  test('lists every entry newest-first with pagination and void flags', async () => {
    const db = getDb(env.DB)
    await seedUser('user-2')
    for (let i = 1; i <= 6; i += 1) {
      await saveSale(
        db,
        {
          id: `sale-${i}`,
          day: manilaDayOf(now),
          lines: [{ name: 'Sheets', qty: 1, amountC: 100 * i }],
        },
        i % 2 === 0 ? user : 'user-2',
        now + i,
      )
    }
    await saveRestock(db, {
      id: 'restock-1',
      day: manilaDayOf(now),
      supplier: 'Supplier Co',
      lines: [{ name: 'Sheets', qty: 5, costC: 2500 }],
    }, user, now + 7)
    await env.DB.prepare(
      `INSERT INTO expenses (id, request_hash, created_by, created_at, source, day, description, amount_c)
       VALUES ('expense-1', 'hash-expense', ?1, ?2, 'app', ?3, 'Transport', 35000)`,
    )
      .bind(user, now + 8, manilaDayOf(now))
      .run()
    await env.DB.prepare(`UPDATE sales SET voided_at = ?1, voided_by = ?2 WHERE id = 'sale-3'`)
      .bind(now + 9, user)
      .run()

    const firstPage = await listTransactions(db, { limit: 4 })
    expect(firstPage.rows.map((row) => row.id)).toEqual(['expense-1', 'restock-1', 'sale-6', 'sale-5'])
    expect(firstPage.rows[0]).toMatchObject({ type: 'expense', summary: 'Transport', amountC: 35000, voided: false })
    expect(firstPage.rows[1]).toMatchObject({ type: 'restock', summary: 'Supplier Co: 1 line(s)', amountC: 2500 })
    expect(firstPage.nextCursor).not.toBeNull()

    const secondPage = await listTransactions(db, { before: firstPage.nextCursor, limit: 4 })
    expect(secondPage.rows.map((row) => row.id)).toEqual(['sale-4', 'sale-3', 'sale-2', 'sale-1'])
    const voided = secondPage.rows.find((row) => row.id === 'sale-3')
    expect(voided).toMatchObject({ voided: true, type: 'sale' })
    expect(secondPage.nextCursor).toBeNull()

    expect(decodeCursor(encodeCursor({ day: '2026-08-12', createdAt: 5, id: 'x' }))).toEqual({
      day: '2026-08-12',
      createdAt: 5,
      id: 'x',
    })
    expect(decodeCursor('garbage|data')).toBeNull()
    expect(decodeCursor(null)).toBeNull()
  })
})
