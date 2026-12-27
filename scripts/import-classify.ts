import { endOfManilaDay } from '../src/domain/day.ts'
import { buildExceptions } from './import-exceptions.ts'
import { buildSummary, monthNumberOf } from './import-summary.ts'
import type {
  ClassifiedLog,
  DayTotals,
  DraftExpense,
  DraftLine,
  ExpensePlan,
  ImportPlan,
  ItemPlan,
  RawRow,
  SaleLinePlan,
  SalePlan,
  SeenName,
} from './import-plan.ts'

/**
 * Row classification for the spreadsheet import (pos-prototype plan, Import
 * rules 1-6): what each 'sales per day' row means, and how the classified
 * rows become the import plan. Pure: no I/O, so the same code runs in the
 * node CLI, in unit tests and inside the D1 test pool.
 */

const CENTAVOS = 100
const DAY_LOG_SHEET = 'sales per day'
const EXPENSE_PREFIX = /^Expense\/?s\b\s*:?\s*/
const EMBEDDED_COUNT = /\d+\s*(?:pcs|pieces?)(?![a-z/])/i

/** Same normalization as itemKey in src/domain/schemas.ts (kept separate so
 * the importer stays importable outside the Astro graph). */
export function nameKeyOf(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Rule 3: 'bracelet 13pcs' embeds a count (no item), '3pcs/set' is a set
 * spec (an item). */
export function hasEmbeddedCount(nameKey: string): boolean {
  return EMBEDDED_COUNT.test(nameKey)
}

function fail(row: number, message: string): never {
  throw new RangeError(`row ${row}: ${message}`)
}

function pesos(row: number, raw: string | null, what: string, allowNegative = false): number {
  if (raw === null || raw === '') fail(row, `${what} is missing`)
  const value = Number(raw)
  if (!Number.isInteger(value)) fail(row, `${what} '${raw}' is not an integer`)
  if (value < 0 && !allowNegative) fail(row, `${what} '${raw}' is negative`)
  return value * CENTAVOS
}

async function idFor(kind: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}:${key}`))
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let index = 0; index < 12; index += 1) hex += bytes[index]!.toString(16).padStart(2, '0')
  return `imp-${hex}`
}

function walkRows(year: number, rows: readonly RawRow[]): ClassifiedLog {
  const dayOf = (raw: RawRow): string => {
    const month = raw.month !== null ? monthNumberOf(raw.month) : undefined
    if (month === undefined) fail(raw.row, `unknown month '${raw.month ?? ''}'`)
    if (raw.day === null || raw.day === '') fail(raw.row, 'day is missing')
    const day = Number(raw.day)
    if (!Number.isInteger(day) || day < 1 || day > 31) fail(raw.row, `day '${raw.day}' is out of range`)
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }

  const lines: DraftLine[] = []
  const expenses: DraftExpense[] = []
  const dayTotals = new Map<string, DayTotals>()
  const totalsOf = (day: string): DayTotals => {
    const existing = dayTotals.get(day)
    if (existing) return existing
    const fresh: DayTotals = { totalRow: null, total: null, netRow: null, net: null }
    dayTotals.set(day, fresh)
    return fresh
  }

  for (const raw of rows) {
    const text = raw.text?.trim() ?? ''
    if (text === '' || text === 'Item/s') continue
    if (text === 'Total') {
      const totals = totalsOf(dayOf(raw))
      totals.totalRow = raw.row
      totals.total = pesos(raw.row, raw.sales, 'Total amount')
      continue
    }
    if (text.startsWith('Net Sales for the day')) {
      const totals = totalsOf(dayOf(raw))
      totals.netRow = raw.row
      totals.net = pesos(raw.row, raw.sales, 'Net amount', true)
      continue
    }
    if (EXPENSE_PREFIX.test(text)) {
      // Rule 4: zero-amount placeholder rows are skipped entirely.
      if (raw.sales === null || raw.sales === '' || Number(raw.sales) === 0) {
        if (raw.sales !== null && raw.sales !== '' && !Number.isInteger(Number(raw.sales))) {
          fail(raw.row, `expense amount '${raw.sales}' is not an integer`)
        }
        continue
      }
      const amountC = pesos(raw.row, raw.sales, 'expense amount')
      const description = text.replace(EXPENSE_PREFIX, '')
      if (description === '') fail(raw.row, 'expense without a description')
      expenses.push({ row: raw.row, day: dayOf(raw), description, amountC })
      continue
    }
    if (text.toLowerCase() === 'no sales') continue
    const nameKey = nameKeyOf(text)
    lines.push({
      row: raw.row,
      day: dayOf(raw),
      description: text,
      nameKey: hasEmbeddedCount(nameKey) ? null : nameKey,
      sourceQty: raw.qty === '' ? null : raw.qty,
      amountC: pesos(raw.row, raw.sales, 'sales amount'),
      costC: raw.cost === null || raw.cost === '' ? null : pesos(raw.row, raw.cost, 'cost'),
    })
  }

  const linesByDay = new Map<string, DraftLine[]>()
  for (const line of lines) {
    const dayLines = linesByDay.get(line.day)
    if (dayLines) dayLines.push(line)
    else linesByDay.set(line.day, [line])
  }
  const names = new Map<string, SeenName>()
  for (const line of lines) {
    if (line.nameKey === null) continue
    const existing = names.get(line.nameKey)
    if (existing) existing.rows.push(line.row)
    else
      names.set(line.nameKey, {
        name: line.description.replace(/\s+/g, ' '),
        rows: [line.row],
        firstDay: line.day,
      })
  }
  return { lines, expenses, linesByDay, dayTotals, names }
}

export async function classifySpreadsheet(year: number, rows: readonly RawRow[]): Promise<ImportPlan> {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new RangeError(`invalid year ${String(year)}`)
  }
  const log = walkRows(year, rows)

  const sales: SalePlan[] = []
  const saleLines: SaleLinePlan[] = []
  for (const [day, dayLines] of log.linesByDay) {
    const id = await idFor('sale', `${DAY_LOG_SHEET}:${dayLines[0]!.row}`)
    sales.push({ id, day, createdAt: endOfManilaDay(day) })
    dayLines.forEach((line, index) => {
      saleLines.push({
        saleId: id,
        lineNo: index + 1,
        nameKey: line.nameKey,
        description: line.description,
        qty: null,
        sourceQty: line.sourceQty,
        amountC: line.amountC,
        costC: line.costC,
        sourceRow: line.row,
      })
    })
  }

  const items: ItemPlan[] = []
  for (const [nameKey, seen] of log.names) {
    items.push({ id: await idFor('item', nameKey), name: seen.name, nameKey, rows: seen.rows })
  }

  const expenses: ExpensePlan[] = []
  for (const expense of log.expenses) {
    expenses.push({
      id: await idFor('expense', `${DAY_LOG_SHEET}:${expense.row}`),
      day: expense.day,
      createdAt: endOfManilaDay(expense.day),
      description: expense.description,
      amountC: expense.amountC,
      sourceRow: expense.row,
    })
  }

  return {
    year,
    items,
    sales,
    lines: saleLines,
    expenses,
    exceptions: buildExceptions(log, items),
    summary: buildSummary(log, sales, items),
  }
}
