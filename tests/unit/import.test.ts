import { describe, expect, test } from 'vitest'
import { classifySpreadsheet, hasEmbeddedCount } from '../../scripts/import-classify'
import { itemKey } from '../../src/domain/names'
import { importStatements } from '../../scripts/import-statements'
import { monthlyReconciliation, reconcile } from '../../scripts/import-summary'
import type { RawRow } from '../../scripts/import-plan'

/**
 * Row classification tests for the spreadsheet importer. All fixtures are
 * synthetic: invented names and amounts that exercise the import rules, never
 * rows from the shop's workbook.
 */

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

/** A small synthetic log covering every import rule (see the tests below). */
function ruleFixture(): RawRow[] {
  return [
    // Day 1: cost on both lines (rule 6), one blank-qty line (rule 2).
    row(2, 'March', '20', '1', 'gizmo', '100', '50'),
    row(3, 'March', '20', '1', 'trinket  3pcs/set', '100', '50'),
    row(4, 'March', '20', null, 'Total', '200'),
    row(5, 'March', '20', null, 'Expense/s : fuel', '30'),
    row(6, 'March', '20', null, 'Net Sales for the day', '170'),
    // Day 2: header repeated per block, GIZMO normalises to the same item.
    row(8, 'March', '21', null, 'GIZMO', '235'),
    row(9, 'March', '21', '1', 'widget 13pcs', '1040'),
    row(10, 'March', '21', null, 'Total', '1275'),
    row(11, 'March', '21', null, 'Expense/s', '0'),
    row(12, 'March', '21', null, 'Net Sales for the day', '1275'),
    // Day 3: 'no sales' with a kept expense (rule 4) and a negative net.
    row(14, 'May', '8', '0', 'no sales', '0'),
    row(15, 'May', '8', null, 'Expense/s: gas', '100'),
    row(16, 'May', '8', null, 'Net Sales for the day', '-100'),
    // Day 4: repeated identical lines (rule 6).
    row(18, 'July', '7', '1', 'eyepatch', '100'),
    row(19, 'July', '7', '1', 'sunglass toy', '100'),
    row(20, 'July', '7', '1', 'eyepatch', '100'),
    row(21, 'July', '7', null, 'Total', '300'),
    row(22, 'July', '7', null, 'Net Sales for the day', '300'),
    // Day 5: expense matches two same-day lines -> ambiguous note (rule 5).
    row(24, 'Sep', '8', '1', 'tube big', '100'),
    row(25, 'Sep', '8', '1', 'tube small', '100'),
    row(26, 'Sep', '8', null, 'Total', '200'),
    row(27, 'Sep', '8', null, 'Expense/s:  "refund"', '100'),
    row(28, 'Sep', '8', null, 'Net Sales for the day', '100'),
    // Day 6: expense matches the day's total -> flagged (rule 5).
    row(30, 'May', '7', '1', 'spark toy', '150'),
    row(31, 'May', '7', '1', 'filter toy', '20'),
    row(32, 'May', '7', null, 'Total', '170'),
    row(33, 'May', '7', null, 'Expense/s:parts used for repair', '170'),
    row(34, 'May', '7', null, 'Net Sales for the day', '0'),
    // Day 7: expense matches exactly one same-day line -> flagged (rule 5).
    row(36, 'July', '21', '1', 'volt toy', '180'),
    row(37, 'July', '21', '1', 'brake fluid toy', '60'),
    row(38, 'July', '21', null, 'Total', '240'),
    row(39, 'July', '21', null, 'Expense/s: brake fluid toy', '60'),
    row(40, 'July', '21', null, 'Net Sales for the day', '180'),
    // Likely duplicate names for the owner (rule 3).
    row(42, 'April', '3', '1', '2t lamp oil', '60'),
    row(43, 'May', '27', '1', 'lamp oil 2t', '60'),
    row(44, 'April', '4', '1', 'petrol x', '60'),
    row(45, 'May', '28', '1', 'petrol x plus', '60'),
    // Same text and amount with contradictory quantities (rule 2).
    row(47, 'June', '1', '2', 'flex pen @ 10', '20'),
    row(48, 'June', '2', '1', 'flex pen @ 10', '20'),
  ]
}

describe('name normalization and embedded counts', () => {
  test('nameKey trims, collapses runs and lowercases', () => {
    expect(itemKey('  GIZMO   13 ')).toBe('gizmo 13')
    expect(itemKey('trinket  3pcs/set')).toBe('trinket 3pcs/set')
  })

  test('embedded count detection matches pcs counts but not set or pack specs', () => {
    expect(hasEmbeddedCount('widget 13pcs')).toBe(true)
    expect(hasEmbeddedCount('widget 11 pcs')).toBe(true)
    expect(hasEmbeddedCount('widget 15 pieces')).toBe(true)
    expect(hasEmbeddedCount('trinket 3pcs/set')).toBe(false)
    expect(hasEmbeddedCount('tube 2.75x17')).toBe(false)
    expect(hasEmbeddedCount('paper short 1 pack')).toBe(false)
    expect(hasEmbeddedCount('flex pen @ 10')).toBe(false)
  })
})

describe('classifySpreadsheet', () => {
  test('classifies rows by text: Total, Net and Expense rows never become lines (rule 1)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    expect(plan.lines.map((line) => line.sourceRow)).toEqual([
      2, 3, 8, 9, 18, 19, 20, 24, 25, 30, 31, 36, 37, 42, 43, 44, 45, 47, 48,
    ])
    // One sale header per day with lines: 12 days here (the 'no sales' day has none).
    expect(plan.sales).toHaveLength(12)
    expect(plan.sales.map((sale) => sale.day)).toContain('2026-03-20')
  })

  test('keeps the original quantity and always sets qty to NULL (rule 2)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const byRow = new Map(plan.lines.map((line) => [line.sourceRow, line]))
    expect(byRow.get(8)?.sourceQty).toBeNull() // blank in the sheet
    expect(byRow.get(47)?.sourceQty).toBe('2') // contradictory qty kept verbatim
    expect(byRow.get(48)?.sourceQty).toBe('1')
    expect(plan.lines.every((line) => line.qty === null)).toBe(true)
  })

  test('names are kept word for word; only embedded-count names have no item (rule 3)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const byRow = new Map(plan.lines.map((line) => [line.sourceRow, line]))
    expect(byRow.get(3)?.description).toBe('trinket  3pcs/set') // internal run kept
    expect(byRow.get(3)?.nameKey).toBe('trinket 3pcs/set')
    expect(byRow.get(9)?.nameKey).toBeNull() // 'widget 13pcs' has no item
    expect(plan.items.map((item) => item.nameKey)).toEqual(
      expect.arrayContaining(['gizmo', 'trinket 3pcs/set', 'flex pen @ 10']),
    )
    // 'GIZMO' reuses the 'gizmo' item: one item row for both lines.
    expect(plan.items.filter((item) => item.nameKey === 'gizmo')).toHaveLength(1)
    expect(plan.items.every((item) => item.nameKey.length > 0)).toBe(true)
  })

  test('lists likely duplicate names for the owner, grouped, without merging (rule 3)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const groups = plan.exceptions.likelyDuplicateNames
    const keyGroups = groups.map((group) => group.names.map((n) => n.nameKey).sort())
    expect(keyGroups).toContainEqual(['2t lamp oil', 'lamp oil 2t'])
    expect(keyGroups).toContainEqual(['petrol x', 'petrol x plus'])
    for (const group of groups) {
      expect(group.names.length).toBeGreaterThan(1)
      for (const name of group.names) expect(name.rows.length).toBeGreaterThan(0)
    }
    // Nothing was merged: both members stay separate items.
    expect(plan.items.filter((i) => i.nameKey === 'lamp oil 2t' || i.nameKey === '2t lamp oil')).toHaveLength(2)
  })

  test("a 'no sales' day creates no line but keeps its expense; zero expenses are skipped (rule 4)", async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    expect(plan.sales.map((sale) => sale.day)).not.toContain('2026-05-08')
    const expenseRows = plan.expenses.map((expense) => expense.sourceRow)
    expect(expenseRows).toEqual([5, 15, 27, 33, 39]) // row 11 (amount 0) is absent
    const gas = plan.expenses.find((expense) => expense.sourceRow === 15)
    expect(gas?.day).toBe('2026-05-08')
    expect(gas?.description).toBe('gas')
  })

  test('flags expenses that match same-day sales exactly and notes the ambiguous one (rule 5)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const flaggedRows = plan.exceptions.flaggedExpenses.map((flag) => flag.row)
    expect(flaggedRows).toEqual([33, 39]) // total match, then single-line match
    expect(plan.exceptions.flaggedExpenses[0]?.reason).toContain("day's total sales")
    expect(plan.exceptions.flaggedExpenses[1]?.reason).toContain('same-day sale line 37')
    const note = plan.exceptions.notes.find((n) => n.row === 27)
    expect(note?.text).toContain('cannot be known')
    expect(note?.text).toContain('24, 25')
    // The ambiguous refund is still imported as an expense, unchanged.
    expect(plan.expenses.find((e) => e.sourceRow === 27)?.description).toBe('"refund"')
  })

  test('imports cost only where the sheet has it and keeps repeated lines (rule 6)', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const byRow = new Map(plan.lines.map((line) => [line.sourceRow, line]))
    expect(byRow.get(2)?.costC).toBe(5000)
    expect(byRow.get(3)?.costC).toBe(5000)
    expect(byRow.get(8)?.costC).toBeNull()
    expect(byRow.get(18)).toBeTruthy()
    expect(byRow.get(20)).toBeTruthy() // identical repeat line kept
  })

  test('money is integer centavos and days are Manila YYYY-MM-DD', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    expect(plan.lines.find((l) => l.sourceRow === 2)?.amountC).toBe(10000)
    expect(plan.expenses.find((e) => e.sourceRow === 5)?.amountC).toBe(3000)
    expect(plan.sales.every((sale) => /^\d{4}-\d{2}-\d{2}$/.test(sale.day))).toBe(true)
  })

  test('ids are deterministic: the same sheet classifies to the same ids', async () => {
    const first = await classifySpreadsheet(2026, ruleFixture())
    const second = await classifySpreadsheet(2026, ruleFixture())
    expect(second).toEqual(first)
    const ids = new Set([...first.sales.map((s) => s.id), ...first.expenses.map((e) => e.id), ...first.items.map((i) => i.id)])
    expect(ids.size).toBe(first.sales.length + first.expenses.length + first.items.length)
  })

  test('reconciles every day against the sheet Total and Net rows', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    expect(reconcile(plan)).toEqual([])
    expect(plan.summary.dayChecks).toHaveLength(7) // days carrying a Total or Net row
    const noSalesDay = plan.summary.dayChecks.find((check) => check.day === '2026-05-08')
    expect(noSalesDay?.net).toBe(-10000)

    const tampered = ruleFixture().map((r) => (r.row === 4 ? { ...r, sales: '999' } : r))
    const bad = await classifySpreadsheet(2026, tampered)
    expect(reconcile(bad)).toEqual([expect.stringContaining('2026-03-20')])
  })

  test('rejects structurally impossible rows', async () => {
    await expect(classifySpreadsheet(2026, [row(2, 'March', '20', '1', 'gizmo', '-5')])).rejects.toThrow(
      /row 2.*negative/,
    )
    await expect(classifySpreadsheet(2026, [row(2, 'March', '20', '1', 'gizmo', '10.5')])).rejects.toThrow(
      /row 2.*integer/,
    )
    await expect(classifySpreadsheet(2026, [row(2, 'March', '32', '1', 'gizmo', '10')])).rejects.toThrow(
      /row 2.*day/,
    )
    await expect(classifySpreadsheet(2026, [row(2, 'March', '20', null, 'Expense/s', '10')])).rejects.toThrow(
      /row 2.*description/,
    )
    await expect(classifySpreadsheet(2026, [row(2, 'March', '20', '1', 'gizmo', '10', '5'), row(4, 'March', '20', null, 'Total', null)])).rejects.toThrow(
      /row 4/,
    )
  })
})

describe('importStatements', () => {
  test('builds INSERT OR IGNORE statements in dependency order with NULL qty and stock_at', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const statements = importStatements(plan)
    expect(statements.every((s) => s.sql.startsWith('INSERT OR IGNORE'))).toBe(true)
    const firstItem = statements.findIndex((s) => s.sql.includes('INTO items'))
    const firstSale = statements.findIndex((s) => s.sql.includes('INTO sales ('))
    const firstLine = statements.findIndex((s) => s.sql.includes('INTO sale_lines'))
    const firstExpense = statements.findIndex((s) => s.sql.includes('INTO expenses'))
    expect(firstItem).toBeGreaterThanOrEqual(0)
    expect(firstItem).toBeLessThan(firstSale)
    expect(firstSale).toBeLessThan(firstLine)
    expect(firstLine).toBeLessThan(firstExpense)
    expect(statements).toHaveLength(plan.items.length + plan.sales.length + plan.lines.length + plan.expenses.length)

    const line = statements.find((s) => s.sql.includes('INTO sale_lines'))
    expect(line?.sql).toContain('qty, amount_c, cost_c, stock_at')
    expect(line?.sql).toMatch(/\?, NULL, \?, \?, NULL, 0, NULL, \?, \?\)/) // qty, stock_at NULL
    const item = statements.find((s) => s.sql.includes('INTO items'))
    expect(item?.sql).toContain('price_c, active) VALUES (?, ?, ?, NULL, 1)')
    const expense = statements.find((s) => s.sql.includes('INTO expenses'))
    expect(expense?.sql).toContain("'import'")
  })

  test('line statements resolve the item by name key at insert time', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const gizmo = plan.lines.find((line) => line.sourceRow === 2)
    const statement = importStatements(plan).find(
      (s) => s.sql.includes('INTO sale_lines') && s.params[3] === gizmo?.description,
    )
    expect(statement?.sql).toContain('(SELECT id FROM items WHERE name_key = ?)')
  })
})

describe('monthlyReconciliation', () => {
  test('expense totals must match the summary sheet; net mismatches are warnings', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    // The summary sheet's total row sums daily nets (expenses deducted), so the
    // expected totals below are net figures.
    const perMonth = [
      { label: 'March', total: 1445, expenses: 30 },
      { label: 'May', total: 20, expenses: 270 },
      { label: 'June', total: 40, expenses: 0 },
      { label: 'July', total: 480, expenses: 60 },
      { label: 'Sept', total: 100, expenses: 100 },
      { label: 'April', total: 120, expenses: 0 },
    ]
    // Computed: March 1475/30, April 120/0, May 290/270, June 40/0, July 540/60, Sept 200/100.
    const good = monthlyReconciliation(plan, perMonth)
    expect(good.failures).toEqual([])
    expect(good.warnings).toEqual([])

    const badExpenses = perMonth.map((m) => (m.label === 'May' ? { ...m, expenses: 999 } : m))
    const failed = monthlyReconciliation(plan, badExpenses)
    expect(failed.failures).toEqual([expect.stringContaining('May')])

    const badTotals = perMonth.map((m) => (m.label === 'Sept' ? { ...m, total: 999 } : m))
    const warned = monthlyReconciliation(plan, badTotals)
    expect(warned.failures).toEqual([])
    expect(warned.warnings).toEqual([expect.stringContaining('Sept')])
  })

  test('accepts both Sep and Sept spellings', async () => {
    const plan = await classifySpreadsheet(2026, ruleFixture())
    const result = monthlyReconciliation(plan, [
      { label: 'March', total: 1445, expenses: 30 },
      { label: 'April', total: 120, expenses: 0 },
      { label: 'May', total: 20, expenses: 270 },
      { label: 'June', total: 40, expenses: 0 },
      { label: 'July', total: 480, expenses: 60 },
      { label: 'Sept', total: 100, expenses: 100 },
    ])
    expect(result.failures).toEqual([])
    expect(result.warnings).toEqual([])
  })
})
