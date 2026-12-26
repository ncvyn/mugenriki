export function isApproved(
  email: string | null | undefined,
  list: string | null | undefined,
): boolean {
  const candidate = email?.trim().toLowerCase()
  if (!candidate || !list) return false

  return list
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
    .includes(candidate)
}
