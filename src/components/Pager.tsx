import { ChevronLeft, ChevronRight } from 'lucide-react'
import { locale, t } from '../i18n'
import { cn } from '../lib/utils'

/** 1 … 4 5 6 … 20 */
function pageList(cur: number, count: number): (number | '…')[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  const from = Math.max(2, cur - 1)
  const to = Math.min(count - 1, cur + 1)
  return [1, ...(from > 2 ? ['…' as const] : []), ...Array.from({ length: to - from + 1 }, (_, i) => from + i), ...(to < count - 1 ? ['…' as const] : []), count]
}

/** « 1–50 sur 20 000 » and page buttons, under a long list. Hidden when everything fits on one page. */
export function Pager({ page, pageCount, from, shown, total, onPage, className }: { page: number; pageCount: number; from: number; shown: number; total: number; onPage: (n: number) => void; className?: string }) {
  if (pageCount <= 1) return null
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-hairline', className)}>
      <p className="text-xs text-ink-mute tnum">{t('{from}–{to} sur {total}', { from: (from + 1).toLocaleString(locale()), to: (from + shown).toLocaleString(locale()), total: total.toLocaleString(locale()) })}</p>
      <nav className="flex items-center gap-1" aria-label={t('Pagination')}>
        <button className="btn btn-xs btn-quiet" aria-label={t('Page précédente')} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        {pageList(page, pageCount).map((n, i) =>
          n === '…' ? (
            <span key={`e${i}`} className="w-8 text-center text-xs text-ink-mute">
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
    </div>
  )
}
