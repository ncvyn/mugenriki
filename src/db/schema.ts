import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { user } from './auth-schema'

const dayPattern = sql.raw("GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'")
const voidPairCheck = (table: { voidedAt: AnySQLiteColumn; voidedBy: AnySQLiteColumn }) =>
  sql`(${table.voidedAt} IS NULL AND ${table.voidedBy} IS NULL) OR (${table.voidedAt} IS NOT NULL AND ${table.voidedBy} IS NOT NULL)`

export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull().unique(),
    priceC: integer('price_c'),
    active: integer('active', { mode: 'boolean' }).notNull().default(sql`1`),
  },
  (t) => [
    check('items_name_key_not_empty', sql`length(${t.nameKey}) > 0`),
    check('items_price_non_negative', sql`${t.priceC} IS NULL OR (typeof(${t.priceC}) = 'integer' AND ${t.priceC} >= 0)`),
    check('items_active_bool', sql`typeof(${t.active}) = 'integer' AND ${t.active} IN (0, 1)`),
  ],
)

export const sales = sqliteTable(
  'sales',
  {
    id: text('id').primaryKey(),
    requestHash: text('request_hash'),
    createdBy: text('created_by').references(() => user.id),
    createdAt: integer('created_at').notNull(),
    voidedAt: integer('voided_at'),
    voidedBy: text('voided_by').references(() => user.id),
    source: text('source').notNull(),
    kind: text('kind').notNull(),
    day: text('day').notNull(),
    replacesId: text('replaces_id')
      .unique()
      .references((): AnySQLiteColumn => sales.id),
  },
  (t) => [
    check('sales_source_valid', sql`${t.source} IN ('app', 'import')`),
    check('sales_kind_valid', sql`${t.kind} IN ('sale', 'return')`),
    check('sales_day_format', sql`length(${t.day}) = 10 AND ${t.day} ${dayPattern}`),
    check(
      'sales_source_author_hash',
      sql`(${t.source} = 'app' AND ${t.createdBy} IS NOT NULL AND ${t.requestHash} IS NOT NULL AND length(${t.requestHash}) > 0) OR (${t.source} = 'import' AND ${t.createdBy} IS NULL AND ${t.requestHash} IS NULL)`,
    ),
    check('sales_void_pair', voidPairCheck(t)),
    index('sales_day_idx').on(t.day),
  ],
)

export const saleLines = sqliteTable(
  'sale_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    saleId: text('sale_id')
      .notNull()
      .references(() => sales.id),
    lineNo: integer('line_no').notNull(),
    itemId: text('item_id').references(() => items.id),
    description: text('description').notNull(),
    qty: integer('qty'),
    amountC: integer('amount_c').notNull(),
    costC: integer('cost_c'),
    stockAt: integer('stock_at'),
    restock: integer('restock', { mode: 'boolean' }).notNull().default(sql`0`),
    returnOf: integer('return_of').references((): AnySQLiteColumn => saleLines.id),
    sourceRow: integer('source_row').unique(),
    sourceQty: text('source_qty'),
  },
  (t) => [
    check('sale_lines_line_no_positive', sql`typeof(${t.lineNo}) = 'integer' AND ${t.lineNo} > 0`),
    check('sale_lines_qty_positive', sql`${t.qty} IS NULL OR (typeof(${t.qty}) = 'integer' AND ${t.qty} > 0)`),
    check('sale_lines_amount_non_negative', sql`typeof(${t.amountC}) = 'integer' AND ${t.amountC} >= 0`),
    check('sale_lines_cost_non_negative', sql`${t.costC} IS NULL OR (typeof(${t.costC}) = 'integer' AND ${t.costC} >= 0)`),
    check('sale_lines_restock_bool', sql`typeof(${t.restock}) = 'integer' AND ${t.restock} IN (0, 1)`),
    unique('sale_lines_sale_line_no').on(t.saleId, t.lineNo),
    index('sale_lines_item_id_idx').on(t.itemId),
    index('sale_lines_return_of_idx').on(t.returnOf),
  ],
)

export const restocks = sqliteTable(
  'restocks',
  {
    id: text('id').primaryKey(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id),
    createdAt: integer('created_at').notNull(),
    voidedAt: integer('voided_at'),
    voidedBy: text('voided_by').references(() => user.id),
    day: text('day').notNull(),
    supplier: text('supplier'),
    replacesId: text('replaces_id')
      .unique()
      .references((): AnySQLiteColumn => restocks.id),
  },
  (t) => [
    check('restocks_request_hash_not_empty', sql`length(${t.requestHash}) > 0`),
    check('restocks_day_format', sql`length(${t.day}) = 10 AND ${t.day} ${dayPattern}`),
    check('restocks_void_pair', voidPairCheck(t)),
  ],
)

export const restockLines = sqliteTable(
  'restock_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    restockId: text('restock_id')
      .notNull()
      .references(() => restocks.id),
    lineNo: integer('line_no').notNull(),
    itemId: text('item_id')
      .notNull()
      .references(() => items.id),
    qty: integer('qty').notNull(),
    costC: integer('cost_c'),
    stockAt: integer('stock_at').notNull(),
  },
  (t) => [
    check('restock_lines_line_no_positive', sql`typeof(${t.lineNo}) = 'integer' AND ${t.lineNo} > 0`),
    check('restock_lines_qty_positive', sql`typeof(${t.qty}) = 'integer' AND ${t.qty} > 0`),
    check('restock_lines_cost_non_negative', sql`${t.costC} IS NULL OR (typeof(${t.costC}) = 'integer' AND ${t.costC} >= 0)`),
    unique('restock_lines_restock_line_no').on(t.restockId, t.lineNo),
    index('restock_lines_item_id_idx').on(t.itemId),
  ],
)

export const stockCounts = sqliteTable(
  'stock_counts',
  {
    id: text('id').primaryKey(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id),
    createdAt: integer('created_at').notNull(),
    voidedAt: integer('voided_at'),
    voidedBy: text('voided_by').references(() => user.id),
    itemId: text('item_id')
      .notNull()
      .references(() => items.id),
    qty: integer('qty').notNull(),
    countedAt: integer('counted_at').notNull(),
  },
  (t) => [
    check('stock_counts_request_hash_not_empty', sql`length(${t.requestHash}) > 0`),
    check('stock_counts_qty_non_negative', sql`typeof(${t.qty}) = 'integer' AND ${t.qty} >= 0`),
    check('stock_counts_void_pair', voidPairCheck(t)),
    index('stock_counts_item_counted_idx').on(t.itemId, t.countedAt),
  ],
)

export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    requestHash: text('request_hash'),
    createdBy: text('created_by').references(() => user.id),
    createdAt: integer('created_at').notNull(),
    voidedAt: integer('voided_at'),
    voidedBy: text('voided_by').references(() => user.id),
    source: text('source').notNull(),
    day: text('day').notNull(),
    description: text('description').notNull(),
    amountC: integer('amount_c').notNull(),
    sourceRow: integer('source_row').unique(),
    replacesId: text('replaces_id')
      .unique()
      .references((): AnySQLiteColumn => expenses.id),
  },
  (t) => [
    check('expenses_source_valid', sql`${t.source} IN ('app', 'import')`),
    check('expenses_day_format', sql`length(${t.day}) = 10 AND ${t.day} ${dayPattern}`),
    check('expenses_amount_positive', sql`typeof(${t.amountC}) = 'integer' AND ${t.amountC} > 0`),
    check(
      'expenses_source_author_hash',
      sql`(${t.source} = 'app' AND ${t.createdBy} IS NOT NULL AND ${t.requestHash} IS NOT NULL AND length(${t.requestHash}) > 0) OR (${t.source} = 'import' AND ${t.createdBy} IS NULL AND ${t.requestHash} IS NULL)`,
    ),
    check('expenses_void_pair', voidPairCheck(t)),
    index('expenses_day_idx').on(t.day),
  ],
)

export type Item = typeof items.$inferSelect
export type Sale = typeof sales.$inferSelect
export type SaleLine = typeof saleLines.$inferSelect
export type Restock = typeof restocks.$inferSelect
export type RestockLine = typeof restockLines.$inferSelect
export type StockCount = typeof stockCounts.$inferSelect
export type Expense = typeof expenses.$inferSelect
