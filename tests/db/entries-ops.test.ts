import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { saveExpense } from '@/db/expenses'
import { ensureItem } from '@/db/items'
import { saveSale } from '@/db/sales'
import { saveRestock } from '@/db/restocks'
import { saveReturn } from '@/db/returns'
import { replaceExpense, replaceRestock, replaceSale, voidEntry } from '@/db/entry-ops'
import { getEntryDetail, listTransactions } from '@/db/transactions'
import { setupDatabase } from './setup-db'

await setupDatabase()

const user = 'user-1'
const now = Date.UTC(2026, 11, 26, 10, 0, 0)
const today = '2026-12-26'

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

async function saleLineIds(saleId: string): Promise<number[]> {
  const rows = await env.DB.prepare('SELECT id FROM sale_lines WHERE sale_id = ?1 ORDER BY line_no')
    .bind(saleId)
    .all<{ id: number }>()
  return rows.results.map((row) => row.id)
}

async function lineRows(saleId: string) {
  return env.DB.prepare(
    'SELECT description, qty, amount_c, cost_c, restock, return_of FROM sale_lines WHERE sale_id = ?1 ORDER BY line_no',
  )
    .bind(saleId)
    .all<{
      description: string
      qty: number
      amount_c: number
      cost_c: number | null
      restock: number
      return_of: number | null
    }>()
    .then((result) => result.results)
}

beforeEach(async () => {
  await resetDatabase()
  await seedUser()
})

describe('saveReturn linked', () => {
  test('a resalable return carries proportional cost and restock flag', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, lines: [{ name: 'Sheets', qty: 8, costC: 4000 }] },
      user,
      now,
    )
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 4, amountC: 6400 }] },
      user,
      now + 1000,
    )
    const [lineId] = await saleLineIds('sale-1')

    const result = await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1600 }],
      },
      user,
      now + 2000,
    )
    expect(result).toEqual({ status: 'saved' })

    const lines = await lineRows('return-1')
    expect(lines).toEqual([
      {
        description: 'Sheets',
        qty: 1,
        amount_c: 1600,
        cost_c: 500,
        restock: 1,
        return_of: lineId,
      },
    ])
  })

  test('the final return of a line takes the rounding remainder exactly', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, lines: [{ name: 'Sheets', qty: 8, costC: 4000 }] },
      user,
      now,
    )
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 4, amountC: 6400 }] },
      user,
      now + 1000,
    )
    const [lineId] = await saleLineIds('sale-1')
    const partial = {
      day: today,
      saleId: 'sale-1',
      resalable: true,
      lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1600 }],
    }

    await saveReturn(db, { id: 'return-1', ...partial }, user, now + 2000)
    await saveReturn(db, { id: 'return-2', ...partial }, user, now + 3000)
    await saveReturn(db, { id: 'return-3', ...partial }, user, now + 4000)
    const finalResult = await saveReturn(
      db,
      {
        id: 'return-4',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1600 }],
      },
      user,
      now + 5000,
    )
    expect(finalResult).toEqual({ status: 'saved' })

    const costs: number[] = []
    for (const id of ['return-1', 'return-2', 'return-3', 'return-4']) {
      const rows = await lineRows(id)
      costs.push((rows[0]?.cost_c ?? NaN) as number)
    }
    expect(costs.reduce((sum, cost) => sum + cost, 0)).toBe(2000)
  })

  test('a damaged return costs 0 and does not restock', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, lines: [{ name: 'Sheets', qty: 8, costC: 4000 }] },
      user,
      now,
    )
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 4, amountC: 6400 }] },
      user,
      now + 1000,
    )
    const [lineId] = await saleLineIds('sale-1')

    await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: false,
        lines: [{ saleLineId: String(lineId), qty: 2, amountC: 3200 }],
      },
      user,
      now + 2000,
    )

    const lines = await lineRows('return-1')
    expect(lines[0]).toMatchObject({ qty: 2, amount_c: 3200, cost_c: 0, restock: 0 })
  })

  test('a return exceeding the live returnable quantity is refused by the trigger', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 2, amountC: 2000 }] },
      user,
      now,
    )
    const [lineId] = await saleLineIds('sale-1')

    const result = await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 3, amountC: 3000 }],
      },
      user,
      now + 1000,
    )
    expect(result).toMatchObject({ status: 'rejected' })
    expect((result as { reason?: string }).reason).toMatch(/return quantity exceeds/)

    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM sales WHERE kind = ?1').bind('return').first<{ n: number }>()
    expect(count?.n).toBe(0)
  })

  test('an imported sale is refused a linked return', async () => {
    const db = getDb(env.DB)
    const itemId = await ensureItem(db, 'Sheets')
    await env.DB.prepare(
      `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
       VALUES ('import-sale', NULL, NULL, ?1, NULL, NULL, 'import', 'sale', ?2)`,
    )
      .bind(now, '2026-08-12')
      .run()
    await env.DB.prepare(
      `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at, restock)
       VALUES ('import-sale', 1, ?1, 'Sheets', 2, 2000, NULL, 0)`,
    )
      .bind(itemId)
      .run()
    const [lineId] = await saleLineIds('import-sale')

    const result = await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'import-sale',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }],
      },
      user,
      now,
    )
    expect(result).toMatchObject({ status: 'rejected', reason: /imported sales can only be returned unlinked/ })
  })

  test('an unlinked return keeps cost unknown unless entered', async () => {
    const db = getDb(env.DB)
    const withoutCost = await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        resalable: true,
        lines: [{ name: 'Bracelet', qty: 1, amountC: 1300 }],
      },
      user,
      now,
    )
    expect(withoutCost).toEqual({ status: 'saved' })
    expect(await lineRows('return-1')).toEqual([
      { description: 'Bracelet', qty: 1, amount_c: 1300, cost_c: null, restock: 1, return_of: null },
    ])

    const withCost = await saveReturn(
      db,
      {
        id: 'return-2',
        day: today,
        resalable: true,
        lines: [{ name: 'Bracelet', qty: 1, amountC: 1300, costC: 600 }],
      },
      user,
      now + 1000,
    )
    expect(withCost).toEqual({ status: 'saved' })
    expect((await lineRows('return-2'))[0]).toMatchObject({ cost_c: 600 })
  })

  test('retrying the same return draft is already-saved', async () => {
    const db = getDb(env.DB)
    const input = {
      id: 'return-1',
      day: today,
      resalable: true,
      lines: [{ name: 'Bracelet', qty: 1, amountC: 1300 }],
    }
    await saveReturn(db, input, user, now)
    expect(await saveReturn(db, input, user, now + 1000)).toEqual({ status: 'already-saved' })
  })
})

describe('voidEntry', () => {
  test('cancelling a sale with a live return is refused and nothing changes', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 2, amountC: 2000 }] },
      user,
      now,
    )
    const [lineId] = await saleLineIds('sale-1')
    await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }],
      },
      user,
      now + 1000,
    )

    const result = await voidEntry(db, 'sale', 'sale-1', user, now + 2000)
    expect(result).toMatchObject({ status: 'rejected', reason: /live return/ })
    const sale = await env.DB.prepare('SELECT voided_at FROM sales WHERE id = ?1').bind('sale-1').first<{ voided_at: number | null }>()
    expect(sale?.voided_at).toBeNull()
  })

  test('cancelling twice is a success, and an imported sale is read-only', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 2, amountC: 2000 }] },
      user,
      now,
    )
    expect(await voidEntry(db, 'sale', 'sale-1', user, now + 1000)).toEqual({ status: 'saved' })
    expect(await voidEntry(db, 'sale', 'sale-1', user, now + 2000)).toEqual({ status: 'saved' })

    await env.DB.prepare(
      `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
       VALUES ('import-sale', NULL, NULL, ?1, NULL, NULL, 'import', 'sale', ?2)`,
    )
      .bind(now, '2026-08-12')
      .run()
    const imported = await voidEntry(db, 'sale', 'import-sale', user, now + 3000)
    expect(imported).toMatchObject({ status: 'rejected', reason: /read-only/ })
  })

  test('cancelling a restock and an expense is guarded the same way', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, lines: [{ name: 'Sheets', qty: 5, costC: 2500 }] },
      user,
      now,
    )
    expect(await voidEntry(db, 'restock', 'restock-1', user, now + 1000)).toEqual({ status: 'saved' })
    expect(await voidEntry(db, 'restock', 'restock-1', user, now + 2000)).toEqual({ status: 'saved' })
    expect(await voidEntry(db, 'restock', 'missing', user, now)).toMatchObject({ status: 'rejected', reason: /not found/ })

    await env.DB.prepare(
      `INSERT INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c)
       VALUES ('expense-1', 'hash-1', ?1, ?2, NULL, NULL, 'app', ?3, 'Transport', 35000)`,
    )
      .bind(user, now, today)
      .run()
    expect(await voidEntry(db, 'expense', 'expense-1', user, now + 3000)).toEqual({ status: 'saved' })
    expect(await voidEntry(db, 'expense', 'expense-1', user, now + 4000)).toEqual({ status: 'saved' })
  })
})

describe('replaceSale and replaceRestock', () => {
  test('a corrected sale voids the original and keeps unchanged stock times', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, lines: [{ name: 'Sheets', qty: 8, costC: 4000 }] },
      user,
      now,
    )
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 4, amountC: 6400 }] },
      user,
      now + 1000,
    )
    const originalLine = await env.DB.prepare('SELECT id, stock_at FROM sale_lines WHERE sale_id = ?1').bind('sale-1').first<{ id: number; stock_at: number }>()

    const result = await replaceSale(
      db,
      {
        id: 'sale-2',
        day: today,
        replacesId: 'sale-1',
        lines: [
          { name: 'Sheets', qty: 4, amountC: 8000 },
          { name: 'Bracelet', qty: 1, amountC: 1300 },
        ],
      },
      user,
      now + 2000,
    )
    expect(result).toEqual({ status: 'saved' })

    const original = await env.DB.prepare('SELECT voided_at, voided_by FROM sales WHERE id = ?1').bind('sale-1').first<{ voided_at: number; voided_by: string }>()
    expect(original).toMatchObject({ voided_by: user })
    expect(original?.voided_at).not.toBeNull()

    const newLines = await lineRows('sale-2')
    expect(newLines[0]).toMatchObject({ description: 'Sheets', qty: 4, amount_c: 8000, cost_c: 2000 })
    expect(newLines[1]).toMatchObject({ description: 'Bracelet', qty: 1, amount_c: 1300, cost_c: null })
    const newStockTimes = await env.DB.prepare(
      'SELECT l.stock_at FROM sale_lines l JOIN items i ON i.id = l.item_id WHERE l.sale_id = ?1 AND i.name_key = ?2',
    )
      .bind('sale-2', 'sheets')
      .first<{ stock_at: number }>()
    expect(newStockTimes?.stock_at).toBe(originalLine?.stock_at)
  })

  test('correcting a sale with a live return is refused', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 2, amountC: 2000 }] },
      user,
      now,
    )
    const [lineId] = await saleLineIds('sale-1')
    await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1000 }],
      },
      user,
      now + 1000,
    )

    const result = await replaceSale(
      db,
      {
        id: 'sale-2',
        day: today,
        replacesId: 'sale-1',
        lines: [{ name: 'Sheets', qty: 2, amountC: 2500 }],
      },
      user,
      now + 2000,
    )
    expect(result).toMatchObject({ status: 'rejected', reason: /live return/ })
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM sales WHERE id = ?1').bind('sale-2').first<{ n: number }>()).toMatchObject({ n: 0 })
  })

  test('an imported sale cannot be corrected', async () => {
    const db = getDb(env.DB)
    await env.DB.prepare(
      `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
       VALUES ('import-sale', NULL, NULL, ?1, NULL, NULL, 'import', 'sale', ?2)`,
    )
      .bind(now, '2026-08-12')
      .run()
    const result = await replaceSale(
      db,
      {
        id: 'sale-2',
        day: today,
        replacesId: 'import-sale',
        lines: [{ name: 'Sheets', qty: 1, amountC: 100 }],
      },
      user,
      now,
    )
    expect(result).toMatchObject({ status: 'rejected', reason: /read-only/ })
  })

  test('a corrected restock voids the original in the same batch', async () => {
    const db = getDb(env.DB)
    await saveRestock(
      db,
      { id: 'restock-1', day: today, supplier: 'Old supplier', lines: [{ name: 'Sheets', qty: 5, costC: 2500 }] },
      user,
      now,
    )
    const result = await replaceRestock(
      db,
      {
        id: 'restock-2',
        day: today,
        supplier: 'New supplier',
        replacesId: 'restock-1',
        lines: [{ name: 'Sheets', qty: 6, costC: 3000 }],
      },
      user,
      now + 1000,
    )
    expect(result).toEqual({ status: 'saved' })

    const original = await env.DB.prepare('SELECT voided_at FROM restocks WHERE id = ?1').bind('restock-1').first<{ voided_at: number | null }>()
    expect(original?.voided_at).not.toBeNull()
    const replacement = await env.DB.prepare('SELECT supplier FROM restocks WHERE id = ?1').bind('restock-2').first<{ supplier: string | null }>()
    expect(replacement).toMatchObject({ supplier: 'New supplier' })
  })
})

describe('saveExpense', () => {
  test('saves an expense row with app source, author and request hash', async () => {
    const db = getDb(env.DB)
    const result = await saveExpense(
      db,
      { id: 'expense-1', day: today, description: 'Transport', amountC: 35000 },
      user,
      now,
    )
    expect(result).toEqual({ status: 'saved' })

    const row = await env.DB.prepare(
      'SELECT request_hash, created_by, created_at, voided_at, source, day, description, amount_c FROM expenses WHERE id = ?1',
    )
      .bind('expense-1')
      .first<{ request_hash: string; created_by: string; created_at: number; voided_at: number | null; source: string; day: string; description: string; amount_c: number }>()
    expect(row).toMatchObject({
      created_by: user,
      created_at: now,
      voided_at: null,
      source: 'app',
      day: today,
      description: 'Transport',
      amount_c: 35000,
    })
    expect(row?.request_hash.length).toBeGreaterThan(0)

    const page = await listTransactions(db, { limit: 10 })
    expect(page.rows.find((candidate) => candidate.id === 'expense-1')).toMatchObject({
      type: 'expense',
      summary: 'Transport',
      amountC: 35000,
      source: 'app',
    })
  })

  test('retrying the same draft is already-saved and writes exactly one row', async () => {
    const db = getDb(env.DB)
    const input = { id: 'expense-1', day: today, description: 'Transport', amountC: 35000 }
    expect(await saveExpense(db, input, user, now)).toEqual({ status: 'saved' })
    expect(await saveExpense(db, input, user, now + 1000)).toEqual({ status: 'already-saved' })
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses').first<{ n: number }>()
    expect(count?.n).toBe(1)
  })

  test('the same id with different content is a conflict', async () => {
    const db = getDb(env.DB)
    await saveExpense(db, { id: 'expense-1', day: today, description: 'Transport', amountC: 35000 }, user, now)
    const result = await saveExpense(
      db,
      { id: 'expense-1', day: today, description: 'Fuel', amountC: 40000 },
      user,
      now + 1000,
    )
    expect(result).toMatchObject({ status: 'conflict' })
    const row = await env.DB.prepare('SELECT description FROM expenses WHERE id = ?1').bind('expense-1').first<{ description: string }>()
    expect(row?.description).toBe('Transport')
  })

  test('a zero amount is rejected by the database and writes nothing', async () => {
    const db = getDb(env.DB)
    const result = await saveExpense(
      db,
      { id: 'expense-1', day: today, description: 'Transport', amountC: 0 },
      user,
      now,
    )
    expect(result).toMatchObject({ status: 'rejected' })
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses').first<{ n: number }>()
    expect(count?.n).toBe(0)
  })
})

describe('replaceExpense', () => {
  test('a corrected expense voids the original; an import is read-only', async () => {
    const db = getDb(env.DB)
    await env.DB.prepare(
      `INSERT INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c)
       VALUES ('expense-1', 'hash-1', ?1, ?2, NULL, NULL, 'app', ?3, 'Transport', 35000)`,
    )
      .bind(user, now, today)
      .run()
    const result = await replaceExpense(
      db,
      { id: 'expense-2', day: today, description: 'Fuel', amountC: 40000, replacesId: 'expense-1' },
      user,
      now + 1000,
    )
    expect(result).toEqual({ status: 'saved' })
    const original = await env.DB.prepare('SELECT voided_at FROM expenses WHERE id = ?1').bind('expense-1').first<{ voided_at: number | null }>()
    expect(original?.voided_at).not.toBeNull()

    await env.DB.prepare(
      `INSERT INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c, source_row)
       VALUES ('import-expense', NULL, NULL, ?1, NULL, NULL, 'import', ?2, 'Old transport', 10000, 999)`,
    )
      .bind(now, '2026-08-12')
      .run()
    const imported = await replaceExpense(
      db,
      { id: 'expense-3', day: today, description: 'Fuel', amountC: 1000, replacesId: 'import-expense' },
      user,
      now + 2000,
    )
    expect(imported).toMatchObject({ status: 'rejected', reason: /read-only/ })
  })
})

describe('getEntryDetail and listTransactions flags', () => {
  test('remaining returnable quantity shrinks with live returns and recovers on cancel', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 4, amountC: 6400 }] },
      user,
      now,
    )
    const saleDetail = async () => {
      const detail = await getEntryDetail(db, 'sale-1')
      if (detail?.type !== 'sale') throw new Error('expected a sale detail')
      return detail
    }
    const [lineId] = await saleLineIds('sale-1')
    expect((await saleDetail()).lines[0]).toMatchObject({
      remainingQty: 4,
      remainingAmountC: 6400,
    })

    await saveReturn(
      db,
      {
        id: 'return-1',
        day: today,
        saleId: 'sale-1',
        resalable: true,
        lines: [{ saleLineId: String(lineId), qty: 1, amountC: 1600 }],
      },
      user,
      now + 1000,
    )
    expect((await saleDetail()).lines[0]).toMatchObject({
      remainingQty: 3,
      remainingAmountC: 4800,
    })

    await voidEntry(db, 'sale', 'return-1', user, now + 2000)
    expect((await saleDetail()).lines[0]).toMatchObject({
      remainingQty: 4,
      remainingAmountC: 6400,
    })
  })

  test('an expense detail carries its description and amount for correction', async () => {
    const db = getDb(env.DB)
    await saveExpense(
      db,
      { id: 'expense-1', day: today, description: 'Transport', amountC: 35000 },
      user,
      now,
    )
    expect(await getEntryDetail(db, 'expense-1')).toEqual({
      id: 'expense-1',
      type: 'expense',
      day: today,
      source: 'app',
      voided: false,
      description: 'Transport',
      amountC: 35000,
    })
    expect(await getEntryDetail(db, 'missing')).toBeNull()
  })

  test('list rows carry source and the name of who cancelled', async () => {
    const db = getDb(env.DB)
    await saveSale(
      db,
      { id: 'sale-1', day: today, lines: [{ name: 'Sheets', qty: 1, amountC: 100 }] },
      user,
      now,
    )
    await voidEntry(db, 'sale', 'sale-1', user, now + 1000)
    const page = await listTransactions(db, { limit: 10 })
    const row = page.rows.find((candidate) => candidate.id === 'sale-1')
    expect(row).toMatchObject({ voided: true, cancelledBy: 'Test User', source: 'app', author: 'Test User' })
  })
})
