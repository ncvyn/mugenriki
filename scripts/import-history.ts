import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { classifySpreadsheet } from './import-classify.ts'
import { importStatements } from './import-statements.ts'
import { monthNumberOf, monthlyReconciliation, reconcile } from './import-summary.ts'
import type { ImportPlan, MonthlyFigure, SqlStatement } from './import-plan.ts'
import { readWorkbook } from './import-xlsx.ts'
import type { MonthlySummary } from './import-xlsx.ts'

/**
 * Spreadsheet history importer (pos-prototype step 11).
 *
 *   node scripts/import-history.ts check
 *     Parses the workbook, reconciles it against its own Total/Net rows,
 *     prints the import summary and writes import-exceptions.json.
 *     Never touches a database.
 *
 *   node scripts/import-history.ts apply [--local | --remote] [--database <name>]
 *     Applies the same statements. --local (the default) writes the preview
 *     D1 sqlite directly; --remote executes them through `cf d1 query` in
 *     batches. --database <name> overrides the remote database name (the
 *     default 'mugenriki-db'). Ids are deterministic and every insert is
 *     INSERT OR IGNORE, so a re-run (full or partial, after a failed chunk)
 *     is a no-op.
 */

const WORKBOOK_PATH = 'mugen 1.xlsx'
const EXCEPTIONS_PATH = 'import-exceptions.json'
const D1_STATE_DIR = '.cloudflare/state/v3/d1/miniflare-D1DatabaseObject'
// Default remote database for `apply --remote`; must match the D1 binding in
// cloudflare.config.ts. `--database <name>` overrides it.
const REMOTE_D1_NAME = 'mugenriki-db'
// cf d1 query takes the batch as one argv entry; stay far below the
// per-argument limit by flushing a chunk well before 128 KiB.
const REMOTE_CHUNK_BYTES = 80_000

const USAGE = 'usage: import-history.ts check | apply [--local | --remote] [--database <name>]'

function failUsage(message: string): never {
  console.error(`import-history: ${message}\n${USAGE}`)
  process.exit(2)
}

function monthlyFigures(monthly: MonthlySummary): MonthlyFigure[] {
  return monthly.months.map((label, index) => ({
    label,
    total: monthly.totalDailySales[index] ?? 0,
    expenses: monthly.expenses[index] ?? 0,
  }))
}

async function loadWorkbook(): Promise<{ plan: ImportPlan; monthly: MonthlySummary }> {
  const bytes = await readFile(WORKBOOK_PATH)
  const { monthly, spdRows } = readWorkbook(new Uint8Array(bytes))
  const plan = await classifySpreadsheet(monthly.year, spdRows)

  const dayFailures = reconcile(plan)
  if (dayFailures.length > 0) {
    console.error("import-history: the day rows do not reconcile against the sheet's Total/Net rows:")
    for (const failure of dayFailures) console.error(`  ${failure}`)
    process.exit(1)
  }
  const { failures, warnings } = monthlyReconciliation(plan, monthlyFigures(monthly))
  if (failures.length > 0) {
    console.error('import-history: the monthly expense totals disagree with the summary sheet:')
    for (const failure of failures) console.error(`  ${failure}`)
    process.exit(1)
  }
  for (const warning of warnings) console.warn(`import-history: ${warning}`)
  return { plan, monthly }
}

function printSummary(plan: ImportPlan, monthly: MonthlySummary): void {
  const { summary } = plan
  console.log(`year ${plan.year}, ${summary.saleDayCount} trading days with sale lines`)
  console.log(`sale lines: ${summary.saleLineCount}`)
  console.log(`expenses:   ${summary.expenseCount}`)
  console.log(`items:      ${summary.itemCount} (no price until the owner sets one)`)
  console.log(`sale lines total: ${summary.totalSalesPesos} pesos`)
  console.log(`expenses total:   ${summary.totalExpensesPesos} pesos`)
  console.log(`net:              ${summary.netPesos} pesos`)
  const sheetFigures = new Map(
    monthlyFigures(monthly)
      .map((figure) => [monthNumberOf(figure.label), figure] as const)
      .filter((entry): entry is [number, MonthlyFigure] => entry[0] !== undefined),
  )
  console.log('month      sales  expenses     net  (summary sheet: total / expenses)')
  for (const month of summary.perMonth) {
    const sheet = sheetFigures.get(Number(month.month.slice(5, 7)))
    const net = month.salesPesos - month.expensesPesos
    console.log(
      `${month.month}  ${String(month.salesPesos).padStart(6)}  ${String(month.expensesPesos).padStart(8)}` +
        `  ${String(net).padStart(6)}   ${sheet === undefined ? 'absent' : `${sheet.total} / ${sheet.expenses}`}`,
    )
  }
  console.log(`day checks: ${summary.dayChecks.length}/${summary.dayChecks.length} days reconcile`)
}

async function writeExceptions(plan: ImportPlan): Promise<void> {
  const { exceptions } = plan
  await writeFile(EXCEPTIONS_PATH, `${JSON.stringify(exceptions, null, 2)}\n`, 'utf8')
  console.log(
    `exceptions written to ${EXCEPTIONS_PATH}: ` +
      `${exceptions.likelyDuplicateNames.length} likely-duplicate name groups, ` +
      `${exceptions.flaggedExpenses.length} flagged expenses, ${exceptions.notes.length} notes`,
  )
}

function localD1Path(): string {
  const files = readdirSync(D1_STATE_DIR).filter(
    (name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite',
  )
  if (files.length === 0) {
    throw new Error(`no local D1 database in ${D1_STATE_DIR}; start pnpm preview once first`)
  }
  if (files.length > 1) {
    throw new Error(`ambiguous local D1 databases in ${D1_STATE_DIR}: ${files.join(', ')}`)
  }
  return `${D1_STATE_DIR}/${files[0]}`
}

async function applyLocal(statements: readonly SqlStatement[]): Promise<void> {
  // Loaded lazily so check mode never pulls in the experimental sqlite module.
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(localD1Path())
  try {
    db.exec('BEGIN')
    for (const statement of statements) db.prepare(statement.sql).run(...statement.params)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally {
    db.close()
  }
}

function runCf(args: readonly string[]): Promise<{ stdout: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn('cf', args, { stdio: ['ignore', 'pipe', 'inherit'] })
    let stdout = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ stdout, code: code ?? 1 }))
  })
}

async function remoteDatabaseId(databaseName: string): Promise<string> {
  const { stdout, code } = await runCf(['d1', 'list'])
  if (code !== 0) throw new Error(`\`cf d1 list\` exited with ${code}`)
  const parsed = JSON.parse(stdout) as unknown
  const listing = Array.isArray(parsed) ? parsed : ((parsed as { result?: unknown[] }).result ?? [])
  const entry = (listing as { name?: string; id?: string; uuid?: string }[]).find(
    (database) => database.name === databaseName,
  )
  const id = entry?.id ?? entry?.uuid
  if (id === undefined) {
    throw new Error(`no D1 database named '${databaseName}' was found by \`cf d1 list\``)
  }
  return id
}

async function applyRemote(
  statements: readonly SqlStatement[],
  databaseName: string,
): Promise<void> {
  const databaseId = await remoteDatabaseId(databaseName)
  const chunks: { sql: string; params: (string | number | null)[] }[][] = []
  let current: { sql: string; params: (string | number | null)[] }[] = []
  let bytes = 0
  for (const statement of statements) {
    const encoded = JSON.stringify({ sql: statement.sql, params: statement.params })
    if (current.length > 0 && bytes + encoded.length > REMOTE_CHUNK_BYTES) {
      chunks.push(current)
      current = []
      bytes = 0
    }
    current.push({ sql: statement.sql, params: statement.params })
    bytes += encoded.length
  }
  if (current.length > 0) chunks.push(current)

  for (const [index, chunk] of chunks.entries()) {
    console.log(`remote batch ${index + 1}/${chunks.length}: ${chunk.length} statements`)
    const { code } = await runCf(['d1', 'query', databaseId, '--batch', JSON.stringify(chunk)])
    if (code !== 0) {
      throw new Error(
        `\`cf d1 query\` exited with ${code} in batch ${index + 1}; re-run apply --remote to resume ` +
          '(every statement is INSERT OR IGNORE, so already-applied batches are skipped)',
      )
    }
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const [mode, ...flags] = argv
  if (mode !== 'check' && mode !== 'apply') failUsage(`unknown mode '${mode ?? ''}'`)
  if (mode !== 'apply' && flags.includes('--database')) {
    failUsage("flag '--database' only applies to apply mode")
  }
  let remote = false
  let database = REMOTE_D1_NAME
  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index]
    if (flag === '--local') remote = false
    else if (flag === '--remote') remote = true
    else if (flag === '--database') {
      const value = flags[index + 1]
      if (value === undefined) failUsage("flag '--database' requires a value")
      database = value
      index += 1
    } else failUsage(`unknown flag '${flag}'`)
  }

  const { plan, monthly } = await loadWorkbook()
  printSummary(plan, monthly)
  await writeExceptions(plan)
  if (mode === 'check') return 0

  const statements = importStatements(plan)
  if (remote) await applyRemote(statements, database)
  else await applyLocal(statements)
  console.log(
    `applied ${plan.items.length} items, ${plan.sales.length} sales, ` +
      `${plan.lines.length} sale lines and ${plan.expenses.length} expenses`,
  )
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(await main(process.argv.slice(2)))
}
