export const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

function parseDay(day: string): { year: number; month: number; date: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) throw new RangeError(`Invalid day: ${day}`)
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, date))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== date
  ) {
    throw new RangeError(`Invalid day: ${day}`)
  }
  return { year, month, date }
}

export function isValidManilaDay(day: string): boolean {
  try {
    parseDay(day)
    return true
  } catch {
    return false
  }
}

export function manilaDayOf(utcMs: number): string {
  return new Date(utcMs + MANILA_OFFSET_MS).toISOString().slice(0, 10)
}

export function startOfManilaDay(day: string): number {
  const { year, month, date } = parseDay(day)
  return Date.UTC(year, month - 1, date) - MANILA_OFFSET_MS
}

export function endOfManilaDay(day: string): number {
  return startOfManilaDay(day) + DAY_MS - 1
}

export function addDays(day: string, delta: number): string {
  const { year, month, date } = parseDay(day)
  if (!Number.isInteger(delta)) throw new RangeError('Day delta must be an integer')
  return new Date(Date.UTC(year, month - 1, date) + delta * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

export function monthOfManilaDay(day: string): string {
  parseDay(day)
  return day.slice(0, 7)
}
