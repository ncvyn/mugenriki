import { describe, expect, test } from 'vitest'
import {
  clearDraft,
  draftKey,
  loadDraft,
  openDraft,
  saveDraft,
  type StorageLike,
} from '@/islands/draft'

function memoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  }
}

function refusingStorage(): StorageLike {
  const refuse = () => {
    throw new Error('storage unavailable')
  }
  return { getItem: refuse, setItem: refuse, removeItem: refuse }
}

describe('draft store', () => {
  test('keys are scoped by form kind and user', () => {
    expect(draftKey('sale', 'user-a')).toBe('mugenriki:draft:user-a:sale')
    expect(draftKey('expense', 'user-b')).not.toBe(draftKey('expense', 'user-a'))
    expect(draftKey('sale', 'user-a')).not.toBe(draftKey('restock', 'user-a'))
  })

  test('a fresh draft gets a UUID that survives reloads and retries', () => {
    const storage = memoryStorage()
    const ids: string[] = []
    const open = () => {
      const entry = openDraft(storage, 'sale', 'user-a', { lines: [] }, () => {
        const id = `id-${ids.length + 1}`
        ids.push(id)
        return id
      })
      return entry
    }

    const first = open()
    expect(first.id).toBe('id-1')
    expect(first.savedAt).toBeNull()

    saveDraft(storage, 'sale', 'user-a', first.id, { lines: [{ amount: 100 }] })
    ids.length = 0

    const reopened = open()
    expect(reopened.id).toBe('id-1')
    expect(ids).toEqual([])
    expect(reopened.data).toEqual({ lines: [{ amount: 100 }] })
    expect(reopened.savedAt).toBeTypeOf('number')
  })

  test('saving sets savedAt and the draft loads back unchanged', () => {
    const storage = memoryStorage()
    const entry = openDraft(storage, 'expense', 'user-a', { amountC: 0 })
    const saved = saveDraft(storage, 'expense', 'user-a', entry.id, {
      amountC: 2500,
      note: 'transport',
    })

    expect(saved).toBe(true)
    const loaded = loadDraft(storage, 'expense', 'user-a')
    expect(loaded).toMatchObject({
      id: entry.id,
      data: { amountC: 2500, note: 'transport' },
    })
    expect(loaded?.savedAt).toBeLessThanOrEqual(Date.now())
  })

  test('clearing removes the draft so the next open mints a new UUID', () => {
    const storage = memoryStorage()
    const first = openDraft(storage, 'count', 'user-a', { qty: null })
    saveDraft(storage, 'count', 'user-a', first.id, { qty: 10 })
    expect(clearDraft(storage, 'count', 'user-a')).toBe(true)

    expect(loadDraft(storage, 'count', 'user-a')).toBeNull()
    const second = openDraft(storage, 'count', 'user-a', { qty: null })
    expect(second.id).not.toBe(first.id)
    expect(second.savedAt).toBeNull()
  })

  test('corrupt JSON is treated as no draft, not an error', () => {
    const storage = memoryStorage()
    storage.store.set(draftKey('sale', 'user-a'), '{not json')
    expect(loadDraft(storage, 'sale', 'user-a')).toBeNull()

    const entry = openDraft(storage, 'sale', 'user-a', { lines: [] })
    expect(entry.savedAt).toBeNull()
    expect(entry.id).not.toBe('')
  })

  test('a structurally invalid draft is ignored', () => {
    const storage = memoryStorage()
    storage.store.set(draftKey('sale', 'user-a'), JSON.stringify({ id: 42, data: {} }))
    expect(loadDraft(storage, 'sale', 'user-a')).toBeNull()
  })

  test('unavailable storage never throws and reports failure', () => {
    expect(loadDraft(null, 'sale', 'user-a')).toBeNull()
    expect(saveDraft(null, 'sale', 'user-a', 'id-1', {})).toBe(false)
    expect(clearDraft(null, 'sale', 'user-a')).toBe(false)
    expect(openDraft(null, 'sale', 'user-a', {}).id).not.toBe('')
  })

  test('storage that throws is treated as unavailable', () => {
    const storage = refusingStorage()
    expect(loadDraft(storage, 'sale', 'user-a')).toBeNull()
    expect(saveDraft(storage, 'sale', 'user-a', 'id-1', {})).toBe(false)
    expect(clearDraft(storage, 'sale', 'user-a')).toBe(false)
  })
})
