import { manilaDayOf } from '@/domain/day'
import { itemKey } from '@/domain/schemas'

export interface ItemOption {
  id: string
  name: string
  priceC: number | null
  lastCount: { day: string; qty: number } | null
}

let itemsPromise: Promise<ItemOption[]> | null = null

export function loadItems(): Promise<ItemOption[]> {
  if (!itemsPromise) {
    itemsPromise = fetch('/api/items')
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status))
        const data = (await response.json()) as { items: ItemOption[] }
        return data.items
      })
      .catch((error: unknown) => {
        itemsPromise = null
        throw error
      })
  }
  return itemsPromise
}

/**
 * A backdated entry only needs the before/after-count question when one of
 * its names belongs to an item whose latest live count falls on that day;
 * with a later count the entry is already before it, and with an earlier
 * count the day's count does not govern stock any more.
 */
export function needsCountQuestion(names: string[], day: string, items: ItemOption[]): boolean {
  if (day === manilaDayOf(Date.now())) return false
  const keys = new Set(names.map((name) => itemKey(name)).filter((key) => key !== ''))
  if (keys.size === 0) return false
  return items.some((item) => keys.has(itemKey(item.name)) && item.lastCount?.day === day)
}
