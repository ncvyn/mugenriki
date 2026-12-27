import { env } from 'cloudflare:workers'
import { sql } from 'drizzle-orm'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { ensureItem } from '@/db/items'
import { saveSale } from '@/db/sales'
import { saveRestock } from '@/db/restocks'
import { saveReturn } from '@/db/returns'
import { replaceSale } from '@/db/entry-ops'
import {
  getStock,
  saveStockCount,
  setItemPrice,
  voidStockCount,
} from '@/db/stock'
import { setupDatabase } from './setup-db'

await setupDatabase()

const user = 'user-1'
const now = Date.UTC(2026, 11, 27, 2, 0, 0) // 2026-12-27 10:00 Manila
const today = '2026-12-27'
const backday = '2026-12-26'
const backDayStart = Date.UTC(2026, 11, 26) - 8 * 60 * 60 * 1000
const countedMid = backDayStart + 6 * 60 * 60 * 1000
const backDayEnd = backDayStart + 24 * 60 * 60 * 1000 - 1

async function resetDatabase() {
  for (const table of [
    'sale_lines',
    'restock_lines',
    'stock_counts',
    'restocks',
    'expenses',
    'sales',
    'items',
    'verification',
    'account',
    'session',
    'user',
  ]) {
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

/** A live count mid-way through the backdated day: app counts always record
 * submission time, so backdated history can only be seeded directly. */
async function seedBackCount(name: string, qty: number, itemId?: string) {
  const id = itemId ?? (await ensureItem(getDb(env.DB), name))
  await env.DB.prepare(
    `INSERT INTO stock_counts (id, request_hash, created_by, created_at, voided_at, voided_by, item_id, qty, counted_at)
     VALUES (?1, 'seed', ?2, ?3, NULL, NULL, ?4, ?5, ?6)`,
  )
    .bind(`count-${name.replace(/\W+/g, '-')}`, user, now, id, qty, countedMid)
    .run()
  return id
}

async function stockRow(name: string) {
  const stock = await getStock(getDb(env.DB))
  return stock.find((row) => row.name === name)
}

beforeEach(async () => {
  await resetDatabase()
  await seedUser()
})

describe('saveStockCount', () => {
  test('saves a count for a new item at submission time', async () => {
    const result = await saveStockCount(getDb(env.DB), { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now)
    expect(result).toEqual({ status: 'saved' })

    const row = await stockRow('Brake lever')
    expect(row?.count).toMatchObject({ qty: 5, countedAt: now, countedBy: 'Test User' })
    expect(row?.stock).toBe(5)
  })

  test('reuses the item for the same normalised name', async () => {
    await saveStockCount(getDb(env.DB), { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now)
    await saveStockCount(getDb(env.DB), { id: 'count-2', name: ' brake  LEVER ', qty: 3 }, user, now + 1000)
    const stock = await getStock(getDb(env.DB))
    expect(stock).toHaveLength(1)
    expect(stock[0]?.count).toMatchObject({ qty: 3 })
  })

  test('retrying the same draft is already-saved; the same id with new content is a conflict', async () => {
    const db = getDb(env.DB)
    const input = { id: 'count-1', name: 'Brake lever', qty: 5 }
    await saveStockCount(db, input, user, now)
    expect(await saveStockCount(db, input, user, now + 1000)).toEqual({ status: 'already-saved' })
    expect(await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 6 }, user, now + 2000)).toMatchObject({
      status: 'conflict',
    })
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 5 })
  })

  test('a negative quantity is refused by the CHECK constraint', async () => {
    const itemId = await ensureItem(getDb(env.DB), 'Sheets')
    await expect(
      env.DB.prepare(
        `INSERT INTO stock_counts (id, request_hash, created_by, created_at, voided_at, voided_by, item_id, qty, counted_at)
         VALUES ('c', 'h', ?1, ?2, NULL, NULL, ?3, -1, ?2)`,
      )
        .bind(user, now, itemId)
        .run(),
    ).rejects.toThrow(/qty_non_negative/)
  })
})

describe('voidStockCount', () => {
  test('cancelling twice is a success and the governing count falls back', async () => {
    const db = getDb(env.DB)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now)
    await saveStockCount(db, { id: 'count-2', name: 'Brake lever', qty: 8 }, user, now + 1000)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 8 })

    expect(await voidStockCount(db, 'count-2', user, now + 2000)).toEqual({ status: 'saved' })
    expect(await voidStockCount(db, 'count-2', user, now + 3000)).toEqual({ status: 'saved' })
    expect(await voidStockCount(db, 'missing', user, now)).toMatchObject({ status: 'rejected' })
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 5 })

    expect(await voidStockCount(db, 'count-1', user, now + 4000)).toEqual({ status: 'saved' })
    expect(await stockRow('Brake lever')).toMatchObject({ count: null, stock: null })
  })
})

describe('setItemPrice', () => {
  test('sets and clears the price of an existing item', async () => {
    const db = getDb(env.DB)
    const itemId = await ensureItem(db, 'Brake lever')
    expect(await setItemPrice(db, { id: itemId, priceC: 6400 })).toEqual({ status: 'saved' })
    expect(await stockRow('Brake lever')).toMatchObject({ priceC: 6400 })

    expect(await setItemPrice(db, { id: itemId, priceC: null })).toEqual({ status: 'saved' })
    expect(await stockRow('Brake lever')).toMatchObject({ priceC: null })

    expect(await setItemPrice(db, { id: 'missing', priceC: 100 })).toMatchObject({ status: 'rejected' })
  })
})

describe('getStock', () => {
  test('an item without a live count is not counted, even with movements', async () => {
    const db = getDb(env.DB)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 2, amountC: 2000 }] }, user, now)
    expect(await stockRow('Sheets')).toMatchObject({ count: null, stock: null })
  })

  test('stock = count + later restocks - later sales + later resalable returns', async () => {
    const db = getDb(env.DB)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now)
    await saveRestock(db, { id: 'restock-1', day: today, lines: [{ name: 'Brake lever', qty: 4, costC: null }] }, user, now + 1000)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Brake lever', qty: 3, amountC: 3000 }] }, user, now + 2000)
    const lineId = (
      await env.DB.prepare('SELECT id FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ id: number }>()
    )?.id as number
    await saveReturn(
      db,
      { id: 'return-1', day: today, saleId: 'sale-1', resalable: true, lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }] },
      user,
      now + 3000,
    )
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 7 })
  })

  test('a damaged return adds nothing and voided movements are excluded', async () => {
    const db = getDb(env.DB)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] }, user, now + 1000)
    const lineId = (
      await env.DB.prepare('SELECT id FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ id: number }>()
    )?.id as number
    await saveReturn(
      db,
      { id: 'return-1', day: today, saleId: 'sale-1', resalable: false, lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }] },
      user,
      now + 2000,
    )
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 3 })

    await db.run(sql`UPDATE sales SET voided_at = ${now + 3000}, voided_by = ${user} WHERE id = 'sale-1'`)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 5 })
  })

  test('a movement recorded before the count is already inside it', async () => {
    const db = getDb(env.DB)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] }, user, now + 1000)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now + 5000)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 5 })
  })

  test('negative stock is surfaced, not clamped or refused', async () => {
    const db = getDb(env.DB)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 1 }, user, now)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] }, user, now + 1000)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: -1 })
  })
})

describe('backdated entries and the count question', () => {
  test('a backdated sale lands at end of day and subtracts from stock', async () => {
    const db = getDb(env.DB)
    await seedBackCount('Brake lever', 10)
    await saveSale(db, { id: 'sale-1', day: backday, lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] }, user, now)
    const stockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ stock_at: number }>()
    )?.stock_at as number
    expect(stockAt).toBe(backDayEnd)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 8 })
  })

  test("'before' the count lands one millisecond before it and is excluded", async () => {
    const db = getDb(env.DB)
    await seedBackCount('Brake lever', 10)
    await saveSale(
      db,
      { id: 'sale-1', day: backday, countRelation: 'before', lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] },
      user,
      now,
    )
    const stockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ stock_at: number }>()
    )?.stock_at as number
    expect(stockAt).toBe(countedMid - 1)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 10 })
  })

  test("'before' also holds for backdated restocks and returns", async () => {
    const db = getDb(env.DB)
    await seedBackCount('Brake lever', 10)
    await saveRestock(
      db,
      { id: 'restock-1', day: backday, countRelation: 'before', lines: [{ name: 'Brake lever', qty: 4, costC: null }] },
      user,
      now,
    )
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 10 })

    await saveRestock(db, { id: 'restock-2', day: backday, lines: [{ name: 'Brake lever', qty: 1, costC: null }] }, user, now + 1000)
    await saveSale(db, { id: 'sale-1', day: backday, lines: [{ name: 'Brake lever', qty: 1, amountC: 1000 }] }, user, now + 2000)
    const lineId = (
      await env.DB.prepare('SELECT id FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ id: number }>()
    )?.id as number
    await saveReturn(
      db,
      {
        id: 'return-1',
        day: backday,
        saleId: 'sale-1',
        resalable: true,
        countRelation: 'before',
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }],
      },
      user,
      now + 3000,
    )
    const returnStockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('return-1').first<{ stock_at: number }>()
    )?.stock_at as number
    expect(returnStockAt).toBe(countedMid - 1)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 10 })
  })

  test('cost is only copied from restocks at or before the sale stock time', async () => {
    const db = getDb(env.DB)
    await seedBackCount('Brake lever', 10)
    await saveRestock(db, { id: 'restock-1', day: backday, lines: [{ name: 'Brake lever', qty: 4, costC: 800 }] }, user, now)

    await saveSale(
      db,
      { id: 'sale-before', day: backday, countRelation: 'before', lines: [{ name: 'Brake lever', qty: 1, amountC: 1000 }] },
      user,
      now + 1000,
    )
    const before = (
      await env.DB.prepare('SELECT cost_c FROM sale_lines WHERE sale_id = ?1').bind('sale-before').first<{ cost_c: number | null }>()
    )?.cost_c
    expect(before).toBeNull()

    await saveSale(db, { id: 'sale-after', day: backday, lines: [{ name: 'Brake lever', qty: 1, amountC: 1000 }] }, user, now + 2000)
    const after = (
      await env.DB.prepare('SELECT cost_c FROM sale_lines WHERE sale_id = ?1').bind('sale-after').first<{ cost_c: number | null }>()
    )?.cost_c
    expect(after).toBe(200)
  })

  test("an item not counted that day ignores 'before' and stays at end of day", async () => {
    const db = getDb(env.DB)
    await seedBackCount('Brake lever', 10)
    await saveSale(
      db,
      { id: 'sale-1', day: backday, countRelation: 'before', lines: [{ name: 'Sheets', qty: 1, amountC: 1000 }] },
      user,
      now,
    )
    const stockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ stock_at: number }>()
    )?.stock_at as number
    expect(stockAt).toBe(backDayEnd)
  })

  test("today's entry keeps its submission time even when counted today", async () => {
    const db = getDb(env.DB)
    await saveStockCount(db, { id: 'count-1', name: 'Brake lever', qty: 5 }, user, now + 1000)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Brake lever', qty: 2, amountC: 2000 }] }, user, now + 2000)
    const stockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ stock_at: number }>()
    )?.stock_at as number
    expect(stockAt).toBe(now + 2000)
    expect(await stockRow('Brake lever')).toMatchObject({ stock: 3 })
  })

  test("a corrected sale keeps unchanged lines' stock times and applies 'before' to new items", async () => {
    const db = getDb(env.DB)
    await saveSale(db, { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 1, amountC: 1000 }] }, user, now)
    const originalStockAt = (
      await env.DB.prepare('SELECT stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ stock_at: number }>()
    )?.stock_at as number
    await seedBackCount('Brake lever', 10)

    const result = await replaceSale(
      db,
      {
        id: 'sale-2',
        day: backday,
        replacesId: 'sale-1',
        countRelation: 'before',
        lines: [
          { name: 'Sheets', qty: 1, amountC: 1000 },
          { name: 'Brake lever', qty: 2, amountC: 2000 },
        ],
      },
      user,
      now + 1000,
    )
    expect(result).toEqual({ status: 'saved' })

    const rows = await env.DB.prepare('SELECT item_id, stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-2').all<{
      item_id: string
      stock_at: number
    }>()
    const byName = new Map(
      (await env.DB.prepare('SELECT id, name FROM items').all<{ id: string; name: string }>()).results.map((r) => [
        r.name,
        r.id,
      ]),
    )
    const sheets = rows.results.find((r) => r.item_id === byName.get('Sheets'))
    const lever = rows.results.find((r) => r.item_id === byName.get('Brake lever'))
    expect(sheets?.stock_at).toBe(originalStockAt)
    expect(lever?.stock_at).toBe(countedMid - 1)
  })
})
