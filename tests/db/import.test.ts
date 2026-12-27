import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { classifySpreadsheet } from '../../scripts/import-classify'
import { importStatements } from '../../scripts/import-statements'
import type { ImportPlan, RawRow } from '../../scripts/import-plan'
import { setupDatabase } from './setup-db'

/**
 * apply-path tests against real local D1 (miniflare + the real migrations).
 * The fixture is a synthetic log with invented names, never shop rows.
 */

await setupDatabase()

function row(
  rowNumber: number,
  month: string | null,
  day: string | null,
  qty: string | null,
  text: string | null,
  sales: string | null,
  cost: string | null = null,
): RawRow {
  return { row: rowNumber, month, day, qty, text, sales, cost }
}

function fixtureRows(): RawRow[] {
  return [
    row(2, 'March', '20', '1', 'gizmo', '100', '50'),
    row(3, 'March', '20', '1', 'trinket  3pcs/set', '100', '50'),
    row(4, 'March', '20', null, 'Total', '200'),
    row(5, 'March', '20', null, 'Expense/s : fuel', '30'),
    row(6, 'March', '20', null, 'Net Sales for the day', '170'),
    row(8, 'March', '21', null, 'GIZMO', '235'),
    row(9, 'March', '21', '1', 'widget 13pcs', '1040'),
    row(10, 'March', '21', null, 'Total', '1275'),
    row(11, 'March', '21', null, 'Expense/s', '0'),
    row(12, 'March', '21', null, 'Net Sales for the day', '1275'),
    row(14, 'May', '8', '0', 'no sales', '0'),
    row(15, 'May', '8', null, 'Expense/s: gas', '100'),
    row(16, 'May', '8', null, 'Net Sales for the day', '-100'),
    row(18, 'July', '7', '1', 'eyepatch', '100'),
    row(19, 'July', '7', '1', 'eyepatch', '100'),
    row(20, 'July', '7', null, 'Total', '200'),
    row(21, 'July', '7', null, 'Net Sales for the day', '200'),
  ]
}

async function resetDatabase() {
  for (const table of ['sale_lines', 'restock_lines', 'stock_counts', 'restocks', 'expenses', 'sales', 'items']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

async function applyFixture(): Promise<ImportPlan> {
  const plan = await classifySpreadsheet(2026, fixtureRows())
  await env.DB.batch(importStatements(plan).map((s) => env.DB.prepare(s.sql).bind(...s.params)))
  return plan
}

async function count(table: string): Promise<number> {
  return env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>().then((r) => r?.n ?? 0)
}

beforeEach(async () => {
  await resetDatabase()
})

describe('import apply', () => {
  test("rows land with source 'import', NULL author and hash, NULL qty, source_qty kept", async () => {
    await applyFixture()
    const sale = await env.DB.prepare(`SELECT * FROM sales WHERE day = '2026-03-20'`).first<{
      id: string
      request_hash: string | null
      created_by: string | null
      source: string
      kind: string
    }>()
    expect(sale).toMatchObject({ request_hash: null, created_by: null, source: 'import', kind: 'sale' })

    const lines = await env.DB.prepare(`
      SELECT l.*, s.source FROM sale_lines l JOIN sales s ON s.id = l.sale_id ORDER BY l.source_row
    `).all<{
      source_row: number
      source: string
      qty: number | null
      source_qty: string | null
      stock_at: number | null
      amount_c: number
      cost_c: number | null
      item_id: string | null
      description: string
      line_no: number
    }>()
    const rows = lines.results
    expect(rows.map((l) => l.source_row)).toEqual([2, 3, 8, 9, 18, 19])
    for (const line of rows) {
      expect(line.source).toBe('import')
      expect(line.qty).toBeNull()
      expect(line.stock_at).toBeNull()
    }
    const byRow = new Map(rows.map((l) => [l.source_row, l]))
    expect(byRow.get(2)?.source_qty).toBe('1')
    expect(byRow.get(8)?.source_qty).toBeNull()
    expect(byRow.get(2)?.amount_c).toBe(10000)
    expect(byRow.get(2)?.cost_c).toBe(5000)
    expect(byRow.get(8)?.cost_c).toBeNull()
    expect(byRow.get(19)?.line_no).toBe(2) // repeated line kept as line 2 of its day
  })

  test('items are created once with price NULL; embedded-count lines have no item', async () => {
    await applyFixture()
    const items = await env.DB.prepare(`SELECT id, name, name_key, price_c FROM items`).all<{
      id: string
      name: string
      name_key: string
      price_c: number | null
    }>()
    expect(items.results.map((i) => i.name_key).sort()).toEqual(['eyepatch', 'gizmo', 'trinket 3pcs/set'])
    for (const item of items.results) expect(item.price_c).toBeNull()

    const embedded = await env.DB.prepare(`
      SELECT item_id FROM sale_lines WHERE source_row = 9
    `).first<{ item_id: string | null }>()
    expect(embedded?.item_id).toBeNull()

    const linked = await env.DB.prepare(`
      SELECT l.item_id, i.name_key FROM sale_lines l JOIN items i ON i.id = l.item_id WHERE l.source_row = 2
    `).first<{ name_key: string }>()
    expect(linked?.name_key).toBe('gizmo')
  })

  test('an item that already exists under the same name key is reused, not duplicated', async () => {
    await env.DB.prepare(
      `INSERT INTO items (id, name, name_key, price_c, active) VALUES ('app-item-1', 'gizmo', 'gizmo', 2500, 1)`,
    ).run()
    await applyFixture()
    const items = await env.DB.prepare(`SELECT id, name_key FROM items WHERE name_key = 'gizmo'`).all<{
      id: string
    }>()
    expect(items.results).toHaveLength(1)
    expect(items.results[0]?.id).toBe('app-item-1')
    const line = await env.DB.prepare(
      `SELECT item_id FROM sale_lines WHERE source_row = 2`,
    ).first<{ item_id: string }>()
    expect(line?.item_id).toBe('app-item-1')
  })

  test('a second apply is a no-op', async () => {
    const first = await applyFixture()
    await applyFixture()
    expect(await count('items')).toBe(first.items.length)
    expect(await count('sales')).toBe(first.sales.length)
    expect(await count('sale_lines')).toBe(first.lines.length)
    expect(await count('expenses')).toBe(first.expenses.length)
    const repeated = await env.DB.prepare(
      `SELECT count(*) AS n FROM sale_lines WHERE source_row = 19`,
    ).first<{ n: number }>()
    expect(repeated?.n).toBe(1) // no duplicated lines
  })

  test('expense rules: non-zero only; a no-sales day keeps its expense', async () => {
    await applyFixture()
    const expenses = await env.DB.prepare(`
      SELECT source_row, day, description, amount_c, request_hash, created_by, source FROM expenses ORDER BY source_row
    `).all<{
      source_row: number
      day: string
      description: string
      amount_c: number
      request_hash: string | null
      created_by: string | null
      source: string
    }>()
    expect(expenses.results.map((e) => e.source_row)).toEqual([5, 15])
    for (const expense of expenses.results) {
      expect(expense.source).toBe('import')
      expect(expense.request_hash).toBeNull()
      expect(expense.created_by).toBeNull()
    }
    const gas = expenses.results.find((e) => e.source_row === 15)
    expect(gas?.day).toBe('2026-05-08')
    expect(gas?.description).toBe('gas')
    expect(gas?.amount_c).toBe(10000)
    const may8Sales = await env.DB.prepare(`SELECT count(*) AS n FROM sales WHERE day = '2026-05-08'`).first<{
      n: number
    }>()
    expect(may8Sales?.n).toBe(0)
  })
})
