import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, LoaderCircle, Lock, MessageSquare, Phone, Plus, Search, X } from 'lucide-react'
import { useAccess } from '../auth/access'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { ComposeDrawer, type MessageCtx, type MessageKind, signerName, smsContact } from '../components/messaging'
import { ErrorState, Loading } from '../components/states'
import { Page, PageHeader, RepAvatar } from '../components/ui'
import { inScope, useApp } from '../context/AppContext'
import { COMPANIES, REPS, companyById, repById } from '../data/mock'
import { leadById } from '../data/leads'
import { AMOUNT_RANGES, ageTone, buildDeals, columnById, inAmountRange as matchesAmount, type AmountRange, type PipelineColumn, type PipelineColumnId as ColumnId } from '../data/pipeline'
import { useLeadStageColumns } from '../data/lead-stages'
import { roleIn } from '../data/api-sync'
import { request, useStore } from '../data/store'
import { styleColor, styleLabel } from '../data/status-style'
import { t } from '../i18n'
import { API_MODE } from '../api/config'
import { errorMessage } from '../api/http'
import { updateLead as updateLeadApi } from '../data/actions'
import { updateLead as updateLocalLead } from '../data/store'
import { toast } from '../lib/toast'
import { openCreate } from '../lib/create'
import { cn, money, moneyShort } from '../lib/utils'
import { PAGE_SIZE } from '../components/pagination'
import { companyUuid } from '../data/api-sync'
import { summaryPending, usePipelineSummary } from '../data/pipeline-summary'
import { useRemoteList } from '../data/remote-list'
import type { ApiPipelineSummary, QuoteStatus } from '../api/types'

/**
 * Leads kanban: one column per lead stage, one card per lead (quotes are not on this board). The first four stages and
 * « Non qualifié » are set by hand (drag a card there); the quote stages follow the lead's quotes and fill on their own.
 */

/** One colour per stage: the column's top stripe and dot, and each card's left edge. A custom colour (Paramètres → Statuts) wins. */
type Tone = { bar: string; edge: string; soft: string; ink: string }
const STAGE_TONE: Record<string, Tone> = {
  new: { bar: 'bg-tone-warn', edge: 'border-l-tone-warn', soft: 'bg-tone-warn-soft', ink: 'text-tone-warn-ink' },
  contacted: { bar: 'bg-violet-500', edge: 'border-l-violet-500', soft: 'bg-violet-50', ink: 'text-violet-700' },
  qualified: { bar: 'bg-primary', edge: 'border-l-primary', soft: 'bg-primary-wash', ink: 'text-primary-press' },
  appointment_booked: { bar: 'bg-teal-500', edge: 'border-l-teal-500', soft: 'bg-teal-50', ink: 'text-teal-700' },
  quote_created: { bar: 'bg-ink', edge: 'border-l-ink', soft: 'bg-stone', ink: 'text-ink' },
  quote_sent: { bar: 'bg-data-1-ink', edge: 'border-l-data-1-ink', soft: 'bg-data-1', ink: 'text-data-1-ink' },
  follow_up_required: { bar: 'bg-orange-500', edge: 'border-l-orange-500', soft: 'bg-orange-50', ink: 'text-orange-700' },
  signed: { bar: 'bg-tone-good', edge: 'border-l-tone-good', soft: 'bg-tone-good-soft', ink: 'text-tone-good-ink' },
  refused: { bar: 'bg-tone-critical', edge: 'border-l-tone-critical', soft: 'bg-tone-critical-soft', ink: 'text-tone-critical-ink' },
  disqualified: { bar: 'bg-tone-neutral', edge: 'border-l-tone-neutral', soft: 'bg-sand', ink: 'text-ink-secondary' },
}
/** Columns whose leads have an open quote: « Pipeline ouvert ». */
const OPEN_COLUMNS: ColumnId[] = ['quote_created', 'quote_sent', 'follow_up_required']
/** Quote statuses of the header totals (server summary, before tax). */
const SIGNED_STATUSES: QuoteStatus[] = ['signed', 'completed', 'paid']
const OPEN_STATUSES: QuoteStatus[] = ['none', 'in_quote', 'in_progress', 'to_call_back', 'to_call_back_next_year', 'client_will_call_back', 'reminder_email_sent', 'reminder_email_error']
const subtotalOf = (summary: ApiPipelineSummary, statuses: QuoteStatus[]) => statuses.reduce((n, st) => n + Number(summary.quotes[st]?.subtotal ?? 0), 0)
const EMPTY_FILTERS: FilterValues = { rep: '', amount: '', company: '', age: '' }
/** A stage the company added: neutral until it has its own colour (it always has one with the server). */
const OTHER_TONE: Tone = STAGE_TONE.disqualified

/**
 * The columns are the lead stages of the companies shown (Paramètres → Statuts, with the server). The board is drawn
 * again from the start when that list changes: each column reads its own page of leads.
 */
export default function Pipeline({ viewSwitch }: { viewSwitch?: ReactNode }) {
  const { scope } = useApp()
  const companies = scope === 'all' ? COMPANIES.filter((c) => !API_MODE || roleIn(c.id)).map((c) => c.id) : [scope]
  const { ready, columns } = useLeadStageColumns(companies)
  if (!ready)
    return (
      <Page wide>
        <PageHeader title={t('Leads')} actions={viewSwitch} />
        <div className="bg-white rounded-xl shadow-card">
          <Loading />
        </div>
      </Page>
    )
  return <PipelineBoard key={columns.map((c) => c.id).join()} viewSwitch={viewSwitch} columns={columns} />
}

function PipelineBoard({ viewSwitch, columns: COLUMNS }: { viewSwitch?: ReactNode; columns: PipelineColumn[] }) {
  const { scope } = useApp()
  const navigate = useNavigate()
  const version = useStore()
  const access = useAccess()
  // Rep filter only when the user sees more than their own leads.
  const viewAll = access.seesAll.leads
  const [params] = useSearchParams()
  const forceError = params.get('erreur') === '1'
  const [attempt, setAttempt] = useState(0)
  // API mode: the lists are already in memory (cached on this device and refreshed in the background).
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>(API_MODE ? 'ready' : 'loading')
  const [filters, setFilters] = useState<FilterValues>(EMPTY_FILTERS)
  useEffect(() => {
    setFilters((f) => ({ ...f, rep: '', company: '' }))
  }, [scope])
  useEffect(() => {
    if (API_MODE) return
    let live = true
    setLoad('loading')
    request(null, { ms: 350, fail: forceError && attempt === 0 }).then(
      () => live && setLoad('ready'),
      () => live && setLoad('error'),
    )
    return () => {
      live = false
    }
  }, [attempt, forceError])
  /** Folded columns opened (« Refusé », « Non qualifié »). */
  const [unfolded, setUnfolded] = useState<Partial<Record<ColumnId, boolean>>>({})
  // Each stage shows its first 25 cards (PAGE_SIZE, like every table); « Afficher N de plus » shows the rest. The count
  // and total in its header cover them all.
  const [expanded, setExpanded] = useState<Partial<Record<ColumnId, boolean>>>({})
  const [dragId, setDragId] = useState<string | null>(null)
  const [overCol, setOverCol] = useState<ColumnId | null>(null)
  const [compose, setCompose] = useState<{ kind: MessageKind; ctx: MessageCtx } | null>(null)

  const summaryCompany = filters.company || (scope !== 'all' ? scope : undefined)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const [dq, setDq] = useState('')
  useEffect(() => {
    const id = window.setTimeout(() => setDq(q), 300)
    return () => window.clearTimeout(id)
  }, [q])
  // With the server each column reads its own stage, a page of cards at a time (« Afficher plus » reads the next);
  // a folded column reads nothing until it is opened. Demo: every lead in memory.
  const base = { company: summaryCompany ? companyUuid(summaryCompany) : undefined, rep: filters.rep || undefined, search: dq || undefined }
  const lists = COLUMNS.map((c) =>
    // The columns are fixed while the board is shown (it is drawn again when they change): the same hooks every render.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useRemoteList('leads', API_MODE && (!c.foldable || unfolded[c.id]) ? { ...base, stage: c.id } : null, { limit: PAGE_SIZE }),
  )
  const remoteRows = lists.flatMap((l) => l.rows)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const deals = useMemo(() => (API_MODE ? buildDeals(remoteRows) : buildDeals()), [version, remoteRows.length, lists.map((l) => l.rows.length).join()])
  const listOf = (col: ColumnId) => lists[COLUMNS.findIndex((c) => c.id === col)]
  // Counts from GET /pipeline/summary (leads per stage): final at once. It filters by company and rep only; with the
  // age filter on, or a search, the cards read are counted instead.
  const summaryWanted = API_MODE && !filters.amount && !filters.age && !dq
  const summary = usePipelineSummary(summaryWanted ? { company: summaryCompany ? companyUuid(summaryCompany) : undefined, rep: filters.rep || undefined } : null)
  /** « … » in the counts until the summary arrives (the leads are still downloading). */
  const waiting = summaryPending(summaryWanted, summary)
  const visible = useMemo(
    () =>
      deals.filter(
        (d) =>
          inScope(scope, d.company) &&
          access.lead({ repId: d.repId, company: d.company, createdBy: leadById(d.id)?.createdBy }) &&
          (!filters.rep || d.repId === filters.rep) &&
          matchesAmount(d.amount, (filters.amount || 'all') as AmountRange) &&
          (!filters.company || d.company === filters.company) &&
          (!filters.age || d.days > Number(filters.age)) &&
          // The server searched each column; demo: searched here.
          (API_MODE || !q || matchesQuery(d, q)),
      ),
    [deals, scope, access, filters, q], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const inColumn = (col: ColumnId) => visible.filter((d) => d.col === col).sort((a, b) => b.since - a.since || a.days - b.days || b.amount - a.amount)
  /** Only leads in a stage set by hand move; a lead with a quote follows its quotes. */
  const canDrag = (d: { col: ColumnId }) => !!columnById(d.col, COLUMNS)?.manual
  const phoneOf = (id: string) => leadById(id)?.phone || ''
  /** Search: name, work, quote numbers, phone (digits), city and e-mail. */
  function matchesQuery(d: (typeof deals)[number], needle: string) {
    const lead = leadById(d.id)
    const text = [d.name, d.work, ...d.quoteNos, lead?.city, lead?.email].filter(Boolean).join(' ').toLowerCase()
    if (text.includes(needle)) return true
    const digits = needle.replace(/\D/g, '')
    return digits.length >= 3 && phoneOf(d.id).replace(/\D/g, '').includes(digits)
  }

  const move = async (id: string, col: ColumnId) => {
    const deal = deals.find((d) => d.id === id)
    if (!deal || deal.col === col) return
    const to = columnById(col, COLUMNS)
    if (!to) return
    if (!to.manual) {
      toast(t('Cette étape suit les soumissions du lead : créez ou envoyez une soumission à partir du lead.'))
      return
    }
    if (!canDrag(deal)) {
      toast(t('Ce lead a une soumission : son étape suit ses soumissions.'))
      return
    }
    const message = `${deal.name} → ${to.label ?? styleLabel('lead', to.key)}`
    if (!API_MODE) {
      updateLocalLead(id, { status: to.key, stageChangedAt: new Date().toISOString() })
      toast(message)
      return
    }
    try {
      await updateLeadApi(id, { stageKey: to.id })
      toast(message)
    } catch (e) {
      toast(errorMessage(e))
    }
  }

  if (load !== 'ready') {
    return (
      <Page wide>
        <PageHeader title={t('Leads')} actions={viewSwitch} />
        <div className="bg-white rounded-xl shadow-card">{load === 'loading' ? <Loading /> : <ErrorState title={t('Impossible de charger le pipeline')} onRetry={() => setAttempt((a) => a + 1)} />}</div>
      </Page>
    )
  }

  /** Count of a column (the summary's when there is one, else its cards) and the total of its leads' quotes. */
  const colStats = (col: ColumnId): { count: number; amount: number } => {
    const items = inColumn(col)
    const amount = items.reduce((n, d) => n + d.amount, 0)
    const more = API_MODE && listOf(col).hasMore
    return { count: summary && summaryWanted ? (summary.leads[col] ?? 0) : items.length + (more ? 1 : 0), amount }
  }
  const shownMoney = (n: number) => (waiting ? '…' : moneyShort(n))
  // With the server: the quotes' subtotals from the summary (company and rep); demo: the cards' amounts.
  const openTotal = API_MODE ? (summary ? subtotalOf(summary, OPEN_STATUSES) : 0) : OPEN_COLUMNS.reduce((n, c) => n + colStats(c).amount, 0)
  const signedTotal = API_MODE ? (summary ? subtotalOf(summary, SIGNED_STATUSES) : 0) : colStats('signed').amount
  const reps = REPS.filter((r) => r.company !== 'all' && (scope === 'all' || r.company === scope))
  const filterFields: FilterField[] = [
    ...(viewAll && reps.length > 1 ? [{ key: 'rep', label: 'Représentant', all: 'Tous les représentants', options: reps.map((r) => ({ value: r.id, label: r.name })) }] : []),
    // Demo only: with the server the cards carry no amount (see buildDeals).
    ...(API_MODE ? [] : [{ key: 'amount', label: 'Montant', all: 'Tous les montants', options: AMOUNT_RANGES.filter((r) => r.value !== 'all').map((r) => ({ value: r.value, label: t(r.label) })) }]),
    ...(scope === 'all' ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.map((c) => ({ value: c.id, label: c.name })) }] : []),
    { key: 'age', label: 'Âge du lead', all: 'Toute durée', options: [{ value: '7', label: t('Plus de 7 jours') }, { value: '30', label: t('Plus de 30 jours') }, { value: '90', label: t('Plus de 90 jours') }] },
  ]
  const columns = COLUMNS.filter((c) => !c.foldable || unfolded[c.id])
  const folded = COLUMNS.filter((c) => c.foldable && !unfolded[c.id])

  return (
    <Page wide>
      <PageHeader
        title={access.seesAll.leads ? t('Leads') : t('Vos leads')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {viewSwitch}
            <button className="btn btn-sm btn-primary" onClick={() => openCreate('lead', { company: scope !== 'all' ? scope : undefined })}>
              <Plus className="w-4 h-4" />
              {t('Ajouter un lead')}
            </button>
          </div>
        }
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <label className="relative flex-1 sm:flex-none sm:w-72">
            <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9 pr-8" aria-label={t('Rechercher dans le pipeline')} />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-ink-mute hover:text-ink" aria-label={t('Effacer la recherche')}>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </label>
          <FilterPopover fields={filterFields} value={filters} onChange={setFilters} />
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p className="label-caps">{t('Pipeline ouvert')}</p>
            <p className="text-lg font-semibold tnum">{shownMoney(openTotal)}</p>
          </div>
          <div>
            <p className="label-caps">{t('Signé')}</p>
            <p className="text-lg font-semibold tnum text-tone-good-ink">{shownMoney(signedTotal)}</p>
          </div>
        </div>
      </div>
      <FilterChips fields={filterFields} value={filters} onChange={setFilters} />
      <div className="overflow-x-auto -mx-4 px-4 md:-mx-8 md:px-8 pb-2">
        <div className="flex gap-3 min-w-max items-start">
          {columns.map((col) => {
            const items = inColumn(col.id)
            const { count, amount: total } = colStats(col.id)
            const list = listOf(col.id)
            const shownCards = API_MODE || expanded[col.id] ? items : items.slice(0, PAGE_SIZE)
            const hidden = API_MODE ? (list.hasMore ? Math.max(1, count - items.length) : 0) : items.length - shownCards.length
            const custom = col.color ?? styleColor('lead', col.key)
            const tone = STAGE_TONE[col.id] ?? OTHER_TONE
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  if (!col.manual) return
                  e.preventDefault()
                  setOverCol(col.id)
                }}
                onDragLeave={() => setOverCol((c) => (c === col.id ? null : c))}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragId) move(dragId, col.id)
                  setDragId(null)
                  setOverCol(null)
                }}
                className={cn('w-[18.5rem] shrink-0 rounded-xl bg-stone/60 flex flex-col max-h-[calc(100dvh-17rem)] overflow-hidden transition-shadow', overCol === col.id && 'ring-2 ring-primary bg-primary-wash')}
              >
                <div className={cn('h-1 shrink-0', !custom && tone.bar)} style={custom ? { backgroundColor: custom } : undefined} />
                <div className="px-3 pt-2.5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink flex items-center gap-2 min-w-0">
                      <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', !custom && tone.bar)} style={custom ? { backgroundColor: custom } : undefined} />
                      <span className="truncate">{col.label ?? styleLabel('lead', col.key)}</span>
                      <span className={cn('text-2xs font-bold px-1.5 rounded-full tnum', tone.soft, tone.ink)}>{waiting ? '…' : count}</span>
                    </p>
                    {total > 0 && <p className="text-xs font-semibold tnum text-ink-secondary shrink-0">{shownMoney(total)}</p>}
                  </div>
                  <p className="text-2xs text-ink-mute mt-0.5 truncate flex items-center gap-1">
                    {!col.manual && <Lock className="w-3 h-3 shrink-0" aria-label={t('Suit les soumissions du lead')} />}
                    <span className="truncate">{t(col.hint)}</span>
                  </p>
                </div>
                <div className="px-2 pb-2 space-y-2 overflow-y-auto nav-scroll min-h-0 flex-1">
                  {shownCards.map((d) => (
                    <article
                      key={d.id}
                      draggable={canDrag(d)}
                      onDragStart={() => setDragId(d.id)}
                      onDragEnd={() => {
                        setDragId(null)
                        setOverCol(null)
                      }}
                      onClick={() => navigate(`/leads/${d.id}`)}
                      className={cn('relative bg-white rounded-lg shadow-card border-l-[3px] p-3 hover:shadow-elevated transition-shadow', !custom && tone.edge, canDrag(d) ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer', dragId === d.id && 'opacity-40')}
                      style={custom ? { borderLeftColor: custom } : undefined}
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-ink truncate" title={d.name}>
                            {d.name}
                          </p>
                          <p className="text-2xs text-ink-mute truncate" title={d.work || undefined}>
                            {d.quoteNos.length > 0 && <span className="tnum">{d.quoteNos.join(', ')} · </span>}
                            {d.work ? t(d.work) : !d.quoteNos.length ? t('Lead') : ''}
                          </p>
                        </div>
                        {/* Always visible (no hover overlay): call and text the client. */}
                        <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {phoneOf(d.id) && (
                            <a href={`tel:${phoneOf(d.id).replace(/[^\d+]/g, '')}`} draggable={false} className="w-7 h-7 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary" aria-label={t('Appeler {name}', { name: d.name })} title={phoneOf(d.id)}>
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            draggable={false}
                            onClick={() => setCompose({ kind: 'sms', ctx: { name: d.name, first: d.name.split(' ')[0], quoteNo: d.quoteNos[0], company: companyById(d.company).name, companyId: d.company, rep: signerName(d.repId), contact: smsContact({ leadId: d.id }) } })}
                            className="w-7 h-7 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary"
                            aria-label={t('Texto à {name}', { name: d.name })}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <RepAvatar id={d.repId} size="xs" />
                          <span className="text-2xs text-ink-mute truncate max-w-[6rem]">{repById(d.repId)?.first ?? t('Non assigné')}</span>
                          <span className={cn('text-2xs font-semibold px-1.5 py-0.5 rounded-full tnum shrink-0', ageTone(d.days))} title={t('Jours dans cette étape')}>
                            {t('{n} j', { n: d.days })}
                          </span>
                        </div>
                        <p className="text-sm font-semibold tnum text-ink shrink-0">
                          {d.amount ? money(d.amount, false) : '—'}
                        </p>
                      </div>
                    </article>
                  ))}
                  {hidden > 0 && (
                    <button onClick={() => (API_MODE ? list.loadMore() : setExpanded((m) => ({ ...m, [col.id]: true })))} disabled={list.busy} className="w-full btn btn-xs btn-ghost justify-center">
                      {list.busy ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : API_MODE && !(summary && summaryWanted) ? t('Afficher plus') : t('Afficher {n} de plus', { n: hidden })}
                    </button>
                  )}
                  {list.error && (
                    <button onClick={list.retry} className="w-full btn btn-xs btn-ghost justify-center text-tone-critical-ink">
                      {t('Réessayer')}
                    </button>
                  )}
                  {items.length === 0 && list.loading && <LoaderCircle className="w-4 h-4 animate-spin mx-auto my-6 text-ink-mute" />}
                  {items.length === 0 && !list.loading && !list.error && <p className="text-xs text-ink-faint text-center py-6 border-2 border-dashed border-hairline-strong rounded-lg">{t('Vide')}</p>}
                </div>
              </div>
            )
          })}
          {folded.map((col) => (
            <button key={col.id} onClick={() => setUnfolded((m) => ({ ...m, [col.id]: true }))} className="w-12 shrink-0 self-stretch rounded-xl bg-stone/60 hover:bg-stone flex flex-col items-center py-3 gap-2 text-ink-mute" aria-label={t('Afficher {stage}', { stage: col.label ?? styleLabel('lead', col.key) })}>
              <ChevronRight className="w-4 h-4" />
              <span className="text-xs font-semibold [writing-mode:vertical-rl]">{col.label ?? styleLabel('lead', col.key)} · {waiting ? '…' : colStats(col.id).count}</span>
            </button>
          ))}
          {COLUMNS.some((c) => c.foldable && unfolded[c.id]) && (
            <button onClick={() => setUnfolded({})} className="btn btn-xs btn-ghost self-start mt-3">
              <ChevronDown className="w-3.5 h-3.5 rotate-90" />
              {t('Masquer')}
            </button>
          )}
        </div>
      </div>
      <ComposeDrawer kind={compose?.kind ?? null} ctx={compose?.ctx ?? {}} onClose={() => setCompose(null)} />
    </Page>
  )
}
