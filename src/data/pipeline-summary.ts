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
import { useStore, type QuoteRecord } from './store'

type Query = { company?: string; rep?: string }

const cache = new Map<string, ApiPipelineSummary>()
const keyOf = (q: Query) => `${q.company ?? ''}|${q.rep ?? ''}`

/**
 * The summary for `query` (null: not wanted, or not loaded yet: callers count the list instead). Cached per query;
 * fetched again after the data changes (a status change, a new quote…), once the first download has finished.
 */
export function usePipelineSummary(query: Query | null): ApiPipelineSummary | null {
  const version = useStore()
  const key = query ? keyOf(query) : null
  const [data, setData] = useState<{ key: string; v: ApiPipelineSummary } | null>(() => (key && cache.has(key) ? { key, v: cache.get(key)! } : null))
  const settled = REF.sync.state !== 'loading'

  useEffect(() => {
    if (!API_MODE || !query || !key) return
    let live = true
    // A change made here (status, new quote) bumps the store version: read the counts again, shortly after.
    const id = window.setTimeout(
      () =>
        api.pipelineSummary(query).then(
          (v) => {
            cache.set(key, v)
            if (live) setData({ key, v })
          },
          (e) => console.warn('Pipeline summary failed', e),
        ),
      cache.has(key) ? 600 : 0,
    )
    return () => {
      live = false
      window.clearTimeout(id)
    }
    // While the first download streams, the version changes every few seconds: wait for it to finish.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, settled ? version : -1])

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
