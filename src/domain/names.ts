/** Item-name normalization: the one place the trim and key rules live.
 * Kept free of Astro imports so the node-run importer can share it. */

/** The display form of an item name: trimmed and single-spaced. */
export function trimmedName(name: string): string {
  return name.trim().replace(/\s+/g, ' ')
}

/** The deduplication key of an item name: the trimmed form, lowercased. */
export function itemKey(name: string): string {
  return trimmedName(name).toLowerCase()
}
