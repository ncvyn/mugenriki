/**
 * Unsaved-entry store for entry forms. One draft per form kind and signed-in
 * user, kept in localStorage so a failed save never loses typing (GAP-8).
 * The entry id is minted when the form opens and survives reloads and
 * retries: a retry reuses it, which lets the server recognise the same
 * request (request_hash) and turn a repeat submission into "already saved"
 * instead of a duplicate record.
 */

export type DraftKind = 'sale' | 'expense' | 'restock' | 'count'

export interface DraftEntry<T> {
  id: string
  savedAt: number | null
  data: T
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const PREFIX = 'mugenriki:draft'

export function draftKey(kind: DraftKind, userId: string): string {
  return `${PREFIX}:${userId}:${kind}`
}

function isValidEntry(parsed: unknown): parsed is DraftEntry<unknown> {
  if (typeof parsed !== 'object' || parsed === null) return false
  const entry = parsed as Record<string, unknown>
  return (
    typeof entry['id'] === 'string' &&
    entry['id'] !== '' &&
    (entry['savedAt'] === null || typeof entry['savedAt'] === 'number') &&
    'data' in entry
  )
}

export function loadDraft<T>(
  storage: StorageLike | null,
  kind: DraftKind,
  userId: string,
): DraftEntry<T> | null {
  if (!storage) return null
  let raw: string | null
  try {
    raw = storage.getItem(draftKey(kind, userId))
  } catch {
    return null
  }
  if (raw === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  return isValidEntry(parsed) ? (parsed as DraftEntry<T>) : null
}

export function openDraft<T>(
  storage: StorageLike | null,
  kind: DraftKind,
  userId: string,
  initialData: T,
  makeId: () => string = () => crypto.randomUUID(),
): DraftEntry<T> {
  const existing = loadDraft<T>(storage, kind, userId)
  if (existing) return existing
  return { id: makeId(), savedAt: null, data: initialData }
}

export function saveDraft<T>(
  storage: StorageLike | null,
  kind: DraftKind,
  userId: string,
  id: string,
  data: T,
): boolean {
  if (!storage) return false
  try {
    storage.setItem(
      draftKey(kind, userId),
      JSON.stringify({ id, savedAt: Date.now(), data } satisfies DraftEntry<T>),
    )
    return true
  } catch {
    return false
  }
}

export function clearDraft(
  storage: StorageLike | null,
  kind: DraftKind,
  userId: string,
): boolean {
  if (!storage) return false
  try {
    storage.removeItem(draftKey(kind, userId))
    return true
  } catch {
    return false
  }
}
