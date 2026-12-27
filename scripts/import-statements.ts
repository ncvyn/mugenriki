import type { ImportPlan, SqlStatement } from './import-plan.ts'

/**
 * How the plan lands in D1: deterministic ids collide safely across re-runs,
 * every insert is INSERT OR IGNORE, and a line's item is resolved by name
 * key at insert time so an item the app already created is reused.
 */

export function importStatements(plan: ImportPlan): SqlStatement[] {
  const statements: SqlStatement[] = []
  for (const item of plan.items) {
    statements.push({
      sql: 'INSERT OR IGNORE INTO items (id, name, name_key, price_c, active) VALUES (?, ?, ?, NULL, 1)',
      params: [item.id, item.name, item.nameKey],
    })
  }
  for (const sale of plan.sales) {
    statements.push({
      sql:
        'INSERT OR IGNORE INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day, replaces_id) ' +
        "VALUES (?, NULL, NULL, ?, NULL, NULL, 'import', 'sale', ?, NULL)",
      params: [sale.id, sale.createdAt, sale.day],
    })
  }
  for (const line of plan.lines) {
    statements.push({
      sql:
        'INSERT OR IGNORE INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, cost_c, stock_at, restock, return_of, source_row, source_qty) ' +
        'VALUES (?, ?, (SELECT id FROM items WHERE name_key = ?), ?, NULL, ?, ?, NULL, 0, NULL, ?, ?)',
      params: [
        line.saleId,
        line.lineNo,
        line.nameKey,
        line.description,
        line.amountC,
        line.costC,
        line.sourceRow,
        line.sourceQty,
      ],
    })
  }
  for (const expense of plan.expenses) {
    statements.push({
      sql:
        'INSERT OR IGNORE INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c, source_row, replaces_id) ' +
        "VALUES (?, NULL, NULL, ?, NULL, NULL, 'import', ?, ?, ?, ?, NULL)",
      params: [expense.id, expense.createdAt, expense.day, expense.description, expense.amountC, expense.sourceRow],
    })
  }
  return statements
}
