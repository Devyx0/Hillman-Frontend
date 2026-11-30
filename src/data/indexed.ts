/**
 * Fast lookups in the big collections (CLIENTS, QUOTES, LEADS: up to tens of thousands of rows).
 * `list.find(...)` on every row of a list is quadratic; this keeps a key → position index per list,
 * rebuilt only after the data changed (the store bumps `indexEpoch` on every commit) or when it no longer
 * matches the array. No imports: mock.ts and store.ts both use it without an import cycle.
 */

let epoch = 0
/** Called by the store on every commit: indexes rebuild on their next use. */
export function bumpIndexEpoch() {
  epoch++
}

interface Index {
  epoch: number
  length: number
  pos: Map<string, number>
}
const indexes = new WeakMap<object, Map<string, Index>>()

function build<T>(list: readonly T[], key: (x: T) => string | undefined): Index {
  const pos = new Map<string, number>()
  for (let i = 0; i < list.length; i++) {
    const k = key(list[i])
    // First occurrence wins, like Array.prototype.find.
    if (k !== undefined && !pos.has(k)) pos.set(k, i)
  }
  return { epoch, length: list.length, pos }
}

/** `list.find((x) => key(x) === value)`, in constant time once indexed. `name` identifies the key. */
export function findIndexed<T>(list: readonly T[], name: string, key: (x: T) => string | undefined, value: string | undefined): T | undefined {
  if (value === undefined || value === '') return undefined
  let byName = indexes.get(list)
  if (!byName) indexes.set(list, (byName = new Map()))
  let idx = byName.get(name)
  if (!idx || idx.epoch !== epoch || idx.length !== list.length) byName.set(name, (idx = build(list, key)))
  const i = idx.pos.get(value)
  if (i !== undefined) {
    const item = list[i]
    if (item !== undefined && key(item) === value) return item
    // The array changed without a commit: rebuild once and look again.
    byName.set(name, (idx = build(list, key)))
    const j = idx.pos.get(value)
    return j === undefined ? undefined : list[j]
  }
  return undefined
}

/** Replace every element of a (shared, mutated-in-place) array without spreading huge argument lists. */
export function replaceAll<T>(list: T[], items: readonly T[]) {
  list.length = 0
  for (let i = 0; i < items.length; i += 5000) list.push(...items.slice(i, i + 5000))
}
