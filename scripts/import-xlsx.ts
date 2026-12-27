import { unzipSync } from 'fflate'
import { XMLParser } from 'fast-xml-parser'
import type { RawRow } from './import-plan.ts'

/**
 * Reads the shop workbook (.xlsx) into the raw row shape the classifier
 * consumes. Values stay verbatim strings: numeric-looking shared strings
 * such as a year must not be coerced, and the original quantity text is
 * kept word for word.
 */

export interface MonthlySummary {
  year: number
  months: string[]
  totalDailySales: number[]
  expenses: number[]
}

export interface WorkbookData {
  monthly: MonthlySummary
  spdRows: RawRow[]
}

const SHARED_STRINGS = 'xl/sharedStrings.xml'
const WORKBOOK = 'xl/workbook.xml'
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels'
const TOTAL_ROW_LABEL = /^Total Daily Sales/
const EXPENSE_ROW_LABEL = /^Expense\/?s\b/

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
})

type XmlNode = string | { [key: string]: unknown }

function textOf(node: unknown): string | null {
  if (typeof node === 'string') return node
  if (node !== null && typeof node === 'object' && '#text' in node) {
    const text = (node as { '#text': unknown })['#text']
    return typeof text === 'string' ? text : null
  }
  return null
}

function arrayOf<T>(node: T | T[] | undefined): T[] {
  if (node === undefined) return []
  return Array.isArray(node) ? node : [node]
}

function sharedStrings(xml: string): string[] {
  const sst = parser.parse(xml) as { sst?: { si?: XmlNode | XmlNode[] } }
  return arrayOf(sst.sst?.si).map((si) => {
    const direct = textOf(typeof si === 'string' ? si : (si as { t?: unknown }).t)
    if (direct !== null) return direct
    const runs = typeof si === 'object' && si !== null && 'r' in si ? arrayOf((si as { r?: unknown }).r as never) : []
    return runs
      .map((run) => textOf(typeof run === 'string' ? run : (run as { t?: unknown }).t) ?? '')
      .join('')
  })
}

function columnOf(ref: string): string {
  const match = /^[A-Z]+/.exec(ref)
  if (!match) throw new RangeError(`malformed cell reference '${ref}'`)
  return match[0]
}

function columnOrder(column: string): number {
  let order = 0
  for (const letter of column) order = order * 26 + (letter.charCodeAt(0) - 'A'.charCodeAt(0) + 1)
  return order
}

interface SheetRow {
  row: number
  cells: Map<string, string>
}

function sheetRows(xml: string, strings: readonly string[]): SheetRow[] {
  const worksheet = parser.parse(xml) as {
    worksheet?: { sheetData?: { row?: XmlNode | XmlNode[] } }
  }
  const rows = arrayOf(worksheet.worksheet?.sheetData?.row)
  return rows.map((row) => {
    const record = row as { '@_r'?: string; c?: XmlNode | XmlNode[] }
    const rowNumber = Number(record['@_r'])
    if (!Number.isInteger(rowNumber) || rowNumber < 1) {
      throw new RangeError('worksheet row without a usable row number')
    }
    const cells = new Map<string, string>()
    for (const cell of arrayOf(record.c)) {
      const record2 = cell as { '@_r'?: string; '@_t'?: string; v?: unknown }
      const ref = record2['@_r']
      if (ref === undefined) continue
      const value =
        record2['@_t'] === 's'
          ? strings[Number(textOf(record2.v) ?? '')] ?? null
          : textOf(record2.v)
      if (value !== null) cells.set(columnOf(ref), value)
    }
    return { row: rowNumber, cells }
  })
}

function sheetTarget(name: string, workbook: string, rels: string): string {
  const parsedWorkbook = parser.parse(workbook) as {
    workbook?: { sheets?: { sheet?: XmlNode | XmlNode[] } }
  }
  const parsedRels = parser.parse(rels) as {
    Relationships?: { Relationship?: XmlNode | XmlNode[] }
  }
  const targets = new Map(
    arrayOf(parsedRels.Relationships?.Relationship).map((relationship) => {
      const record = relationship as { '@_Id'?: string; '@_Target'?: string }
      return [record['@_Id'] ?? '', record['@_Target'] ?? '']
    }),
  )
  const sheet = arrayOf(parsedWorkbook.workbook?.sheets?.sheet).find((entry) => {
    const record = entry as { '@_name'?: string }
    return record['@_name'] === name
  }) as { '@_r:id'?: string } | undefined
  const target = sheet !== undefined ? targets.get(sheet['@_r:id'] ?? '') : undefined
  if (target === undefined || target === '') {
    throw new RangeError(`workbook has no '${name}' sheet`)
  }
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`
}

function monthlySummary(rows: readonly SheetRow[]): MonthlySummary {
  const first = rows[0]
  if (first === undefined) throw new RangeError("'monthly sales' sheet is empty")
  const year = Number(first.cells.get('A') ?? '')
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new RangeError(`'monthly sales'!A1 is not a year: '${first.cells.get('A') ?? ''}'`)
  }
  const header = new Map(
    [...first.cells]
      .filter(([column]) => column !== 'A')
      .map(([column, label]) => [column, label.trim()] as const),
  )
  const totalRow = rows.find((row) => TOTAL_ROW_LABEL.test(row.cells.get('A') ?? ''))
  const expenseRow = rows.find((row) => EXPENSE_ROW_LABEL.test(row.cells.get('A') ?? ''))
  const months: string[] = []
  const totalDailySales: number[] = []
  const expenses: number[] = []
  for (const [column, label] of [...header].sort(([a], [b]) => columnOrder(a) - columnOrder(b))) {
    const total = totalRow?.cells.get(column) ?? null
    const expense = expenseRow?.cells.get(column) ?? null
    if (total === null && expense === null) continue
    months.push(label)
    totalDailySales.push(total === null ? 0 : Number(total))
    expenses.push(expense === null ? 0 : Number(expense))
  }
  if (totalDailySales.some((value) => !Number.isFinite(value)) || expenses.some((value) => !Number.isFinite(value))) {
    throw new RangeError("'monthly sales' summary rows hold a non-numeric figure")
  }
  return { year, months, totalDailySales, expenses }
}

export function readWorkbook(bytes: Uint8Array): WorkbookData {
  const files = unzipSync(bytes)
  const decode = (path: string): string => {
    const file = files[path]
    if (file === undefined) throw new RangeError(`workbook part '${path}' is missing`)
    return new TextDecoder().decode(file)
  }
  const strings = sharedStrings(decode(SHARED_STRINGS))
  const monthlyTarget = sheetTarget('monthly sales', decode(WORKBOOK), decode(WORKBOOK_RELS))
  const spdTarget = sheetTarget('sales per day', decode(WORKBOOK), decode(WORKBOOK_RELS))
  const monthly = monthlySummary(sheetRows(decode(monthlyTarget), strings))
  const spdRows: RawRow[] = sheetRows(decode(spdTarget), strings).map((row) => ({
    row: row.row,
    month: row.cells.get('A') ?? null,
    day: row.cells.get('B') ?? null,
    qty: row.cells.get('C') ?? null,
    text: row.cells.get('D') ?? null,
    sales: row.cells.get('E') ?? null,
    cost: row.cells.get('F') ?? null,
  }))
  return { monthly, spdRows }
}
