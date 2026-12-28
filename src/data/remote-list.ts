/**
 * Lists read from the server one page at a time, for what a screen shows: each page asks GET /quotes, /clients or
 * /leads with its own filters (status, stage, company, rep, search…), and « page suivante » reads the next page.
 *
 * Every row read goes into the cache (CLIENTS / QUOTES / LEADS, by id: mergeRows), and each list remembers which ids
 * it showed, per query. Going back to a screen shows its list at once; it is read again in the background when it is
 * more than a minute old, or after a row of its kind changed (invalidateLists).
 *
 * Demo mode (no server) has no remote lists: `useRemoteList` returns `enabled: false` and the pages keep filtering the
 * demo data in memory.
 */
import { useEffect, useSyncExternalStore } from 'react'
import * as api from '../api/endpoints'
import { API_MODE } from '../api/config'
import { mergeRows } from './api-sync'
import { CLIENTS, LEADS, QUOTES, type Client, type Lead } from './mock'
import { findIndexed } from './indexed'
import { useStore, type QuoteRecord } from './store'

export type ListKind = 'quotes' | 'clients' | 'leads'
/** Query string of the list endpoint (without cursor / limit). Empty values are left out. */
export type ListQuery = Record<string, string | number | boolean | undefined | null>

type RowOf<K extends ListKind> = K extends 'quotes' ? QuoteRecord : K extends 'clients' ? Client : Lead & { clientId?: string }

interface Entry {
  kind: ListKind
  query: ListQuery
  limit: number
  ids: string[]
  next: string | null
  total?: number
  /** When the first page was last read (0: never). */
  at: number
  loading: boolean
  error: boolean
  stale: boolean
  /** Bumped on every first-page read: an older answer is dropped. */
  req: number
}

/** A list older than this is read again when a screen shows it. */
const FRESH_MS = 60_000
const entries = new Map<string, Entry>()
const gen: Record<ListKind, number> = { quotes: 0, clients: 0, leads: 0 }

let version = 0
const listeners = new Set<() => void>()
const emit = () => {
  version++
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

const clean = (q: ListQuery) =>
  Object.fromEntries(
    Object.entries(q)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b)),
  )
const keyOf = (kind: ListKind, q: ListQuery, limit: number) => `${kind}|${limit}|${JSON.stringify(clean(q))}`

async function readPage(kind: ListKind, query: ListQuery, cursor: string | undefined, limit: number) {
  const q = { ...clean(query), cursor, limit }
  if (kind === 'quotes') {
    const p = await api.listQuotes(q as Parameters<typeof api.listQuotes>[0])
    return { ids: mergeRows('quotes', p.items), next: p.next_cursor, total: typeof p.total === 'number' ? p.total : undefined }
  }
  if (kind === 'clients') {
    const p = await api.listClients(q as Parameters<typeof api.listClients>[0])
    return { ids: mergeRows('clients', p.items), next: p.next_cursor, total: typeof p.total === 'number' ? p.total : undefined }
  }
  const p = await api.listLeads(q as Parameters<typeof api.listLeads>[0])
  return { ids: mergeRows('leads', p.items), next: p.next_cursor, total: typeof p.total === 'number' ? p.total : undefined }
}

function entryFor(kind: ListKind, query: ListQuery, limit: number) {
  const key = keyOf(kind, query, limit)
  let e = entries.get(key)
  if (!e) entries.set(key, (e = { kind, query: clean(query), limit, ids: [], next: null, at: 0, loading: false, error: false, stale: false, req: 0 }))
  return e
}

/** Read the first page again (`more`: the next one). */
async function load(e: Entry, more: boolean) {
  if (e.loading && more) return
  if (more && !e.next) return
  const req = more ? e.req : ++e.req
  e.loading = true
  e.error = false
  emit()
  try {
    const page = await readPage(e.kind, e.query, more ? (e.next ?? undefined) : undefined, e.limit)
    if (req !== e.req) return
    if (more) {
      const seen = new Set(e.ids)
      e.ids = [...e.ids, ...page.ids.filter((id) => !seen.has(id))]
    } else {
      e.ids = page.ids
      e.at = Date.now()
      e.stale = false
    }
    e.next = page.next
    if (!more) e.total = page.total
  } catch (err) {
    if (req !== e.req) return
    console.warn('List load failed', err)
    e.error = true
  } finally {
    if (req === e.req) e.loading = false
    emit()
  }
}

function lookup(kind: ListKind, id: string) {
  if (kind === 'quotes') return findIndexed(QUOTES as QuoteRecord[], 'id', (x) => x.id, id)
  if (kind === 'clients') return findIndexed(CLIENTS, 'id', (x) => x.id, id)
  return findIndexed(LEADS, 'id', (x) => x.id, id)
}

export interface RemoteList<T> {
  /** False in demo mode, or while `query` is null: use the in-memory data. */
  enabled: boolean
  /** The rows read so far, in the server's order (rows deleted since are left out). */
  rows: T[]
  /** Nothing read yet for this query. */
  loading: boolean
  /** A page is being read (first, next, or a refresh in the background). */
  busy: boolean
  error: boolean
  /** The server has more rows than `rows`. */
  hasMore: boolean
  /** Every matching row, all pages (QA #25); undefined when the server does not count. */
  total?: number
  loadMore: () => void
  retry: () => void
}

/**
 * The rows of a server list for `query` (null: not wanted). Reads the first page when the screen shows it (or when
 * its copy is old or out of date); `loadMore` reads the next.
 */
export function useRemoteList<K extends ListKind>(kind: K, query: ListQuery | null, { limit = 50 }: { limit?: number } = {}): RemoteList<RowOf<K>> {
  useStore()
  useSyncExternalStore(subscribe, () => version)
  const enabled = API_MODE && !!query
  const e = enabled ? entryFor(kind, query!, limit) : undefined
  const key = e ? keyOf(kind, query!, limit) : null
  const g = gen[kind]
  useEffect(() => {
    if (!e) return
    if (!e.loading && (!e.at || e.stale || Date.now() - e.at > FRESH_MS)) void load(e, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, g])
  if (!e) return { enabled: false, rows: [], loading: false, busy: false, error: false, hasMore: false, loadMore: () => undefined, retry: () => undefined }
  const rows = e.ids.map((id) => lookup(kind, id)).filter(Boolean) as RowOf<K>[]
  return {
    enabled: true,
    rows,
    loading: !e.at && !e.error,
    busy: e.loading,
    error: e.error && !e.at,
    hasMore: !!e.next,
    total: e.total,
    loadMore: () => void load(e, true),
    retry: () => void load(e, false),
  }
}

/** Every row of a server list (an explicit action: CSV export, « tout sélectionner »). Pages of 200. */
export async function fetchAll(kind: ListKind, query: ListQuery): Promise<string[]> {
  const ids: string[] = []
  let cursor: string | undefined
  do {
    const page = await readPage(kind, query, cursor, 200)
    ids.push(...page.ids)
    cursor = page.next ?? undefined
  } while (cursor)
  return ids
}
/** Rows of the cache by id (after fetchAll). */
export const rowsOf = <K extends ListKind>(kind: K, ids: string[]) => ids.map((id) => lookup(kind, id)).filter(Boolean) as RowOf<K>[]

/** Counts the edits made on this device (rows added, changed or deleted): counts read from the server go stale. */
let edits = 0
/** Changes after each edit (not when pages of rows arrive). */
export const useDataEdits = () => useSyncExternalStore(subscribe, () => edits)

/** A row of this kind was added, changed or deleted: lists showing it read their first page again. */
export function invalidateLists(kind: ListKind) {
  edits++
  let any = false
  for (const e of entries.values())
    if (e.kind === kind) {
      e.stale = true
      any = true
    }
  if (any) gen[kind]++
  emit()
}

/** Sign-out: forget every list. */
export function clearLists() {
  entries.clear()
  edits++ // counts read for the last user are read again
  emit()
}
