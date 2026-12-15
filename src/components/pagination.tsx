import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { locale, t } from '../i18n'
import { cn } from '../lib/utils'

/**
 * Pagination for every list table: 25 rows a page, back to page 1 whenever the filters, search or sort change.
 *
 *   const pages = usePagination(rows, `${query}|${sort}`)
 *   pages.items.map(...)            // this page's rows
 *   <Pagination {...pages.pager} /> // « 1–25 sur 120 » and the page buttons, under the table
 */
export const PAGE_SIZE = 25

/** 1 … 4 5 6 … 20 */
function pageList(cur: number, count: number): (number | '…')[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  const from = Math.max(2, cur - 1)
  const to = Math.min(count - 1, cur + 1)
  return [1, ...(from > 2 ? ['…' as const] : []), ...Array.from({ length: to - from + 1 }, (_, i) => from + i), ...(to < count - 1 ? ['…' as const] : []), count]
}

export type PaginationProps = {
  page: number
  pageCount: number
  /** Index of this page's first row. */
  from: number
  /** Rows on this page. */
  shown: number
  total: number
  onPage: (n: number) => void
  /** The total is a floor (the server sent only part of the list): shown as « 120+ ». */
  more?: boolean
  /** Shown after the count, e.g. a loading spinner. */
  extra?: ReactNode
  className?: string
}

/** A list read from the server page by page (data/remote-list): the pager offers one more page while it has more. */
export interface RemotePaging {
  hasMore: boolean
  loadMore: () => void
  /** The server's total when known (e.g. from GET /pipeline/summary); else the rows read so far, shown as « N+ ». */
  total?: number
}

/**
 * `resetKey`: whatever changes the list (filters, search, sort) — a new value goes back to page 1.
 * `scrollTop`: scroll the window to the top on a page change (long pages).
 * `remote`: the rows are what the server sent so far; moving past them reads the next server page.
 */
export function usePagination<T>(rows: readonly T[], resetKey: string, { scrollTop = false, remote }: { scrollTop?: boolean; remote?: RemotePaging } = {}) {
  const [at, setAt] = useState({ key: resetKey, n: 1 })
  const loaded = Math.ceil(rows.length / PAGE_SIZE)
  // Only one page past what is read: jumping far ahead would read every page in between.
  const pageCount = Math.max(1, loaded + (remote?.hasMore ? 1 : 0))
  const page = Math.min(at.key === resetKey ? at.n : 1, pageCount)
  const from = (page - 1) * PAGE_SIZE
  const items = rows.slice(from, from + PAGE_SIZE)
  // A page not read yet (or only partly): read the next server page; the rows arrive with the next render.
  const short = !!remote?.hasMore && from + PAGE_SIZE > rows.length
  useEffect(() => {
    if (short) remote!.loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [short, rows.length])
  const goTo = (n: number) => {
    setAt({ key: resetKey, n: Math.max(1, Math.min(pageCount, n)) })
    if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const total = remote?.total !== undefined && remote.hasMore ? Math.max(remote.total, rows.length) : rows.length
  const pager: PaginationProps = { page, pageCount, from, shown: items.length, total, onPage: goTo, more: !!remote?.hasMore && remote.total === undefined }
  return { items, page, pageCount, from, goTo, pager, pending: short && items.length < PAGE_SIZE }
}

/** « 1–25 sur 120 » and the page buttons. Nothing when the list is empty; the buttons only from a second page on. */
export function Pagination({ page, pageCount, from, shown, total, onPage, more, extra, className }: PaginationProps) {
  if (total === 0) return null
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-hairline', className)}>
      <p className="text-xs text-ink-mute tnum flex items-center gap-2">
        {t('{from}–{to} sur {total}', { from: (from + 1).toLocaleString(locale()), to: (from + shown).toLocaleString(locale()), total: total.toLocaleString(locale()) + (more ? '+' : '') })}
        {extra}
      </p>
      {pageCount > 1 && (
        <nav className="flex items-center gap-1" aria-label={t('Pagination')}>
          <button className="btn btn-xs btn-quiet" aria-label={t('Page précédente')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          {pageList(page, pageCount).map((n, i) =>
            n === '…' ? (
              <span key={`e${i}`} className="w-6 text-center text-xs text-ink-mute">
                …
              </span>
            ) : (
              <button key={n} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined} className={cn('w-8 h-8 rounded-md text-xs font-semibold tnum', n === page ? 'bg-ink text-white' : 'hover:bg-sand')}>
                {n}
              </button>
            ),
          )}
          <button className="btn btn-xs btn-quiet" aria-label={t('Page suivante')} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </nav>
      )}
    </div>
  )
}
