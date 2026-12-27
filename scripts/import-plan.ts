/**
 * The importer's data model: what one 'sales per day' row becomes, and the
 * plan the CLI, the tests and the D1 writer all share. Types only; the
 * decisions live in import-classify (rows), import-exceptions (owner review),
 * import-summary (totals and checks) and import-statements (SQL).
 */

export interface RawRow {
  row: number
  month: string | null
  day: string | null
  qty: string | null
  text: string | null
  sales: string | null
  cost: string | null
}

export interface ItemPlan {
  id: string
  name: string
  nameKey: string
  rows: number[]
}

export interface SalePlan {
  id: string
  day: string
  createdAt: number
}

export interface SaleLinePlan {
  saleId: string
  lineNo: number
  nameKey: string | null
  description: string
  qty: null
  sourceQty: string | null
  amountC: number
  costC: number | null
  sourceRow: number
}

export interface ExpensePlan {
  id: string
  day: string
  createdAt: number
  description: string
  amountC: number
  sourceRow: number
}

export interface DuplicateGroup {
  names: { name: string; nameKey: string; rows: number[] }[]
}

export interface FlaggedExpense {
  row: number
  day: string
  description: string
  amountPesos: number
  reason: string
}

export interface ExceptionNote {
  row: number | null
  day: string | null
  text: string
}

export interface ImportExceptions {
  likelyDuplicateNames: DuplicateGroup[]
  flaggedExpenses: FlaggedExpense[]
  notes: ExceptionNote[]
}

export interface DayCheck {
  day: string
  lineSum: number
  total: number | null
  totalRow: number | null
  expenseSum: number
  net: number | null
  netRow: number | null
}

export interface ImportSummary {
  saleLineCount: number
  saleDayCount: number
  expenseCount: number
  itemCount: number
  totalSalesPesos: number
  totalExpensesPesos: number
  netPesos: number
  perMonth: { month: string; salesPesos: number; expensesPesos: number }[]
  dayChecks: DayCheck[]
}

export interface ImportPlan {
  year: number
  items: ItemPlan[]
  sales: SalePlan[]
  lines: SaleLinePlan[]
  expenses: ExpensePlan[]
  exceptions: ImportExceptions
  summary: ImportSummary
}

export interface SqlStatement {
  sql: string
  params: (string | number | null)[]
}

export interface MonthlyFigure {
  label: string
  total: number
  expenses: number
}

/** One classified sale line, before ids and line numbers are assigned. */
export interface DraftLine {
  row: number
  day: string
  description: string
  nameKey: string | null
  sourceQty: string | null
  amountC: number
  costC: number | null
}

/** One classified non-zero expense, before its id is assigned. */
export interface DraftExpense {
  row: number
  day: string
  description: string
  amountC: number
}

/** The Total and Net rows of one day, used only to check (rule 1). */
export interface DayTotals {
  totalRow: number | null
  total: number | null
  netRow: number | null
  net: number | null
}

export interface SeenName {
  name: string
  rows: number[]
  firstDay: string
}

/** Everything the row walk produced, grouped the way the plan is assembled. */
export interface ClassifiedLog {
  lines: DraftLine[]
  expenses: DraftExpense[]
  linesByDay: Map<string, DraftLine[]>
  dayTotals: Map<string, DayTotals>
  names: Map<string, SeenName>
}
