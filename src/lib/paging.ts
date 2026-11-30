/** Page state that resets to page 1 whenever `resetKey` (filters, search, sort) changes. */
export function pageSlice<T>(rows: readonly T[], size: number, at: { key: string; n: number }, resetKey: string) {
  const pageCount = Math.max(1, Math.ceil(rows.length / size))
  const page = Math.min(at.key === resetKey ? at.n : 1, pageCount)
  const from = (page - 1) * size
  return { page, pageCount, from, items: rows.slice(from, from + size) }
}
