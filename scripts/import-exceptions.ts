import type {
  ClassifiedLog,
  DraftExpense,
  DuplicateGroup,
  FlaggedExpense,
  ImportExceptions,
  ItemPlan,
  ExceptionNote,
} from './import-plan.ts'

/**
 * What the owner must review after the import (plan Import rules 3 and 5):
 * likely duplicate names (listed, never merged), expenses that match
 * same-day sales, and judgment calls the sheet leaves open.
 */

const PACK_SPEC = /\d\s*pack\b/i
const UNIT_PRICE = /@\s*\d/i
const CENTAVOS = 100

function tokensOf(nameKey: string): Set<string> {
  return new Set(nameKey.split(/[\s,()]+/).filter((token) => token !== ''))
}

/** Rule 3: names that look like the same product under different spellings
 * are listed for the owner (connected groups), never merged here. Two names
 * are linked when they share at least two words and half their vocabulary. */
export function duplicateGroups(items: readonly ItemPlan[]): DuplicateGroup[] {
  const adjacency = new Map<number, number[]>()
  for (let i = 0; i < items.length; i += 1) adjacency.set(i, [])
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = tokensOf(items[i]!.nameKey)
      const b = tokensOf(items[j]!.nameKey)
      const shared = [...a].filter((token) => b.has(token))
      const union = new Set([...a, ...b])
      if (shared.length >= 2 && shared.length / union.size >= 0.5) {
        adjacency.get(i)!.push(j)
        adjacency.get(j)!.push(i)
      }
    }
  }
  const seen = new Set<number>()
  const groups: DuplicateGroup[] = []
  for (let start = 0; start < items.length; start += 1) {
    if (seen.has(start)) continue
    const members: number[] = []
    const queue = [start]
    while (queue.length > 0) {
      const current = queue.pop()!
      if (seen.has(current)) continue
      seen.add(current)
      members.push(current)
      queue.push(...(adjacency.get(current) ?? []))
    }
    if (members.length < 2) continue
    groups.push({
      names: members
        .map((index) => items[index]!)
        .sort((a, b) => a.rows[0]! - b.rows[0]!)
        .map((item) => ({ name: item.name, nameKey: item.nameKey, rows: item.rows })),
    })
  }
  return groups
}

/** Rule 5: an expense whose amount matches exactly one same-day sale line,
 * or the day's total, is imported unchanged and flagged; one that matches
 * several lines is noted, because the item cannot be known. */
function expenseFlags(log: ClassifiedLog): { flagged: FlaggedExpense[]; notes: ExceptionNote[] } {
  const flagged: FlaggedExpense[] = []
  const notes: ExceptionNote[] = []
  const flag = (expense: DraftExpense, reason: string) => {
    flagged.push({
      row: expense.row,
      day: expense.day,
      description: expense.description,
      amountPesos: expense.amountC / CENTAVOS,
      reason,
    })
  }
  for (const expense of log.expenses) {
    const dayLines = log.linesByDay.get(expense.day) ?? []
    const matching = dayLines.filter((line) => line.amountC === expense.amountC)
    if (matching.length === 1) {
      flag(expense, `amount matches same-day sale line ${matching[0]!.row}`)
    } else if (matching.length > 1) {
      notes.push({
        row: expense.row,
        day: expense.day,
        text:
          `amount matches ${matching.length} same-day sale lines ` +
          `(rows ${matching.map((line) => line.row).join(', ')}); ` +
          'the item cannot be known, so it stays an expense',
      })
    } else if (log.dayTotals.get(expense.day)?.total === expense.amountC) {
      flag(expense, "amount matches the day's total sales")
    }
  }
  return { flagged, notes }
}

/** Rule 3 judgment calls: names whose trailing number could be read as an
 * embedded count but is kept as an item (pack sizes, unit prices). */
function judgmentNotes(log: ClassifiedLog): ExceptionNote[] {
  const notes: ExceptionNote[] = []
  for (const seen of log.names.values()) {
    if (PACK_SPEC.test(seen.name.toLowerCase())) {
      notes.push({
        row: seen.rows[0]!,
        day: seen.firstDay,
        text: `'${seen.name}' is kept as an item: 'pack' reads as a pack size, not an embedded count`,
      })
    } else if (UNIT_PRICE.test(seen.name.toLowerCase())) {
      notes.push({
        row: seen.rows[0]!,
        day: seen.firstDay,
        text: `'${seen.name}' is kept as an item: '@ <number>' reads as a unit price`,
      })
    }
  }
  return notes
}

export function buildExceptions(log: ClassifiedLog, items: readonly ItemPlan[]): ImportExceptions {
  const { flagged, notes } = expenseFlags(log)
  return {
    likelyDuplicateNames: duplicateGroups(items),
    flaggedExpenses: flagged,
    notes: [...notes, ...judgmentNotes(log)],
  }
}
