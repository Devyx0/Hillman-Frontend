/**
 * Counts from GET /pipeline/summary (leads per stage, quotes and subtotals per status), so the Leads board and the
 * Quotes page show final numbers at once instead of counting the lists while they download.
 *
 * The server leaves out imported quotes dated before `excluded_old_migrated.before` (« old migrated »). The Leads
 * board leaves them out too; the Quotes page adds them back from the list (see `statusTotals`).
 */
import { useEffect, useState } from 'react'
import * as api from '../api/endpoints'
import { STATUS_FR } from '../api/mappers'
import type { ApiPipelineSummary, QuoteStatus } from '../api/types'
import { API_MODE } from '../api/config'
import { REF } from './api-sync'
import type { QuoteRecord } from './store'
import { useDataEdits } from './remote-list'

/** company / rep, and the quote list's filters (QA #29: search, period), which count the quotes only. */
type Query = { company?: string; rep?: string; search?: string; from?: string }

const cache = new Map<string, ApiPipelineSummary>()
/** When each summary was read, and at which edit count: a summary is read again after an edit or a minute. */
const readAt = new Map<string, { at: number; edits: number }>()
/** One request per query at a time, shared by every screen that asks. */
const inflight = new Map<string, Promise<ApiPipelineSummary>>()
const keyOf = (q: Query) => `${q.company ?? ''}|${q.rep ?? ''}|${q.search ?? ''}|${q.from ?? ''}`
const FRESH_MS = 60_000

function readSummary(key: string, query: Query, edits: number): Promise<ApiPipelineSummary> {
  const known = inflight.get(key)
  if (known) return known
  const p = api.pipelineSummary(query).then(
    (v) => {
      cache.set(key, v)
      readAt.set(key, { at: Date.now(), edits })
      inflight.delete(key)
      return v
    },
    (e) => {
      inflight.delete(key)
      throw e
    },
  )
  inflight.set(key, p)
  return p
}

/**
 * The summary for `query` (null: not wanted, or not loaded yet: callers count the list instead). Cached per query;
 * fetched again after the data changes (a status change, a new quote…), once the first download has finished.
 */
export function usePipelineSummary(query: Query | null): ApiPipelineSummary | null {
  // Read again after a change made on this device (a status change, a new quote…), not when pages of rows arrive.
  const edits = useDataEdits()
  const key = query ? keyOf(query) : null
  const [data, setData] = useState<{ key: string; v: ApiPipelineSummary } | null>(() => (key && cache.has(key) ? { key, v: cache.get(key)! } : null))

  useEffect(() => {
    if (!API_MODE || !query || !key) return
    const last = readAt.get(key)
    if (cache.has(key) && last && last.edits === edits && Date.now() - last.at < FRESH_MS) return
    let live = true
    // After an edit, shortly after (the server has saved it by then).
    const id = window.setTimeout(
      () =>
        readSummary(key, query, edits).then(
          (v) => live && setData({ key, v }),
          (e) => console.warn('Pipeline summary failed', e),
        ),
      cache.has(key) ? 600 : 0,
    )
    return () => {
      live = false
      window.clearTimeout(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, edits])

  if (!key) return null
  if (data?.key === key) return data.v
  return cache.get(key) ?? null
}

/**
 * True while a wanted summary has not arrived and the lists are still downloading: the list's own counts would be
 * partial, so show a placeholder (« … ») instead.
 */
export const summaryPending = (wanted: boolean, summary: ApiPipelineSummary | null) => API_MODE && wanted && !summary && REF.sync.state !== 'idle'

/** Imported quote dated before the server's cutoff: left out of the summary's quote counts. */
export const isOldMigrated = (q: Pick<QuoteRecord, 'legacy' | 'date'>, before: string) => !!q.legacy && q.date < before

/**
 * Count and subtotal per (French) status label: the summary's figures, plus the given quotes (the old migrated ones
 * the summary leaves out, when the page shows them). "En cours" adds up `none` and `in_progress`.
 */
export function statusTotals(s: ApiPipelineSummary, extra: Pick<QuoteRecord, 'status' | 'amount'>[] = []) {
  const out = new Map<string, { count: number; amount: number }>()
  const add = (label: string, count: number, amount: number) => {
    const cur = out.get(label) ?? { count: 0, amount: 0 }
    out.set(label, { count: cur.count + count, amount: cur.amount + amount })
  }
  for (const [status, v] of Object.entries(s.quotes) as [QuoteStatus, { count: number; subtotal: string }][]) add(STATUS_FR[status] ?? status, v.count, Number(v.subtotal) || 0)
  for (const q of extra) add(q.status, 1, q.amount)
  return {
    count: (labels?: string[]) => [...out].reduce((n, [l, v]) => n + (!labels || labels.includes(l) ? v.count : 0), 0),
    amount: (labels?: string[]) => [...out].reduce((n, [l, v]) => n + (!labels || labels.includes(l) ? v.amount : 0), 0),
    byLabel: out,
  }
}
