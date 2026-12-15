import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, MessageSquare, Pause, Phone, Plus, Search, X } from 'lucide-react'
import { useAccess } from '../auth/access'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { ComposeDrawer, type MessageCtx, type MessageKind, signerName, smsContact } from '../components/messaging'
import { useChangeStatus } from '../components/quote-status'
import { ErrorState, Loading } from '../components/states'
import { OldBadge, Page, PageHeader, RepAvatar } from '../components/ui'
import { inScope, useApp } from '../context/AppContext'
import { COMPANIES, REPS, clientById, clientLang, companyById, repById } from '../data/mock'
import { quoteById, quoteByNo } from '../data/store'
import { leadById } from '../data/leads'
import { AMOUNT_RANGES, COLUMN_STATUS, PIPELINE_COLUMNS as COLUMNS, QUOTE_COLUMNS, ageTone, buildDeals, columnForStatus, inAmountRange as matchesAmount, type AmountRange, type PipelineColumnId as ColumnId } from '../data/pipeline'
import { leadById as findLead } from '../data/leads'
import { request, useStore } from '../data/store'
import { t } from '../i18n'
import { API_MODE } from '../api/config'
import { errorMessage } from '../api/http'
import { updateLead as updateLeadApi } from '../data/actions'
import { toast } from '../lib/toast'
import { openCreate } from '../lib/create'
import { cn, money, moneyShort } from '../lib/utils'
import { PAGE_SIZE } from '../components/pagination'
import { companyUuid } from '../data/api-sync'
import { isOldMigrated, statusTotals, summaryPending, usePipelineSummary } from '../data/pipeline-summary'

/** Same day one year ago (YYYY-MM-DD): the server's cutoff for old imported quotes, until its summary arrives. */
const yearAgo = () => {
  const d = new Date()
  d.setFullYear(d.getFullYear() - 1)
  return d.toLocaleDateString('en-CA')
}

/** Pipeline kanban (mockup: `V3`). Quote cards follow the store; moving one changes the quote's status. */
/** Cards drawn per column before « Afficher plus ». */

/** One colour per stage: the column's top stripe and dot, and each card's left edge. */
const STAGE_TONE: Record<ColumnId, { bar: string; edge: string; soft: string; ink: string }> = {
  lead: { bar: 'bg-violet-500', edge: 'border-l-violet-500', soft: 'bg-violet-50', ink: 'text-violet-700' },
  visite: { bar: 'bg-teal-500', edge: 'border-l-teal-500', soft: 'bg-teal-50', ink: 'text-teal-700' },
  soumission: { bar: 'bg-primary', edge: 'border-l-primary', soft: 'bg-primary-wash', ink: 'text-primary-press' },
  suivi: { bar: 'bg-tone-warn', edge: 'border-l-tone-warn', soft: 'bg-tone-warn-soft', ink: 'text-tone-warn-ink' },
  signe: { bar: 'bg-tone-good', edge: 'border-l-tone-good', soft: 'bg-tone-good-soft', ink: 'text-tone-good-ink' },
  annee: { bar: 'bg-data-9-ink', edge: 'border-l-data-9-ink', soft: 'bg-data-9', ink: 'text-data-9-ink' },
  refuse: { bar: 'bg-tone-critical', edge: 'border-l-tone-critical', soft: 'bg-tone-critical-soft', ink: 'text-tone-critical-ink' },
}
const EMPTY_FILTERS: FilterValues = { rep: '', amount: '', company: '', kind: '', age: '' }

export default function Pipeline({ viewSwitch }: { viewSwitch?: ReactNode }) {
  const { scope } = useApp()
  const navigate = useNavigate()
  const version = useStore()
  const access = useAccess()
  // Rep filter only when the user sees more than their own cards.
  const viewAll = access.seesAll.quotes || access.seesAll.leads
  const status = useChangeStatus({ via: 'pipeline' })
  const [params] = useSearchParams()
  const forceError = params.get('erreur') === '1'
  const [attempt, setAttempt] = useState(0)
  // API mode: the lists are already in memory (cached on this device and refreshed in the background).
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>(API_MODE ? 'ready' : 'loading')
  /** Lead cards moved by hand (leads keep their local behaviour). */
  const [leadMoves, setLeadMoves] = useState<Record<string, ColumnId>>({})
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
  const [showRefused, setShowRefused] = useState(false)
  // Each stage shows its first 25 cards (PAGE_SIZE, like every table); « Afficher N de plus » shows the rest. The count
  // and total in its header cover them all.
  const [expanded, setExpanded] = useState<Partial<Record<ColumnId, boolean>>>({})
  const [dragId, setDragId] = useState<string | null>(null)
  const [overCol, setOverCol] = useState<ColumnId | null>(null)
  const [compose, setCompose] = useState<{ kind: MessageKind; ctx: MessageCtx } | null>(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const deals = useMemo(() => buildDeals().map((d) => (!d.quoteId && leadMoves[d.id] ? { ...d, col: leadMoves[d.id], days: 0, statusLabel: COLUMN_STATUS[leadMoves[d.id]] } : d)), [version, leadMoves])
  // Counts and totals from GET /pipeline/summary: final at once, instead of counting the lists while they download.
  // It filters by company and rep only; with the amount or time-in-stage filter on, the cards are counted instead.
  const summaryCompany = filters.company || (scope !== 'all' ? scope : undefined)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  // While searching, the columns count the matching cards (the server summary counts everything).
  const summaryWanted = API_MODE && !filters.amount && !filters.age && !q
  const summary = usePipelineSummary(summaryWanted ? { company: summaryCompany ? companyUuid(summaryCompany) : undefined, rep: filters.rep || undefined } : null)
  /** « … » in the counts and totals until the summary arrives (the cards are still downloading). */
  const waiting = summaryPending(summaryWanted, summary)
  const shownMoney = (n: number) => (waiting ? '…' : moneyShort(n))
  // Imported quotes dated more than a year ago are not on the board (the server's rule, so cards and counts agree).
  const cutoff = summary?.excluded_old_migrated.before ?? yearAgo()
  const visible = useMemo(
    () =>
      deals.filter(
        (d) =>
          inScope(scope, d.company) &&
          !(API_MODE && d.quoteId && isOldMigrated(quoteById(d.quoteId) ?? { date: '' }, cutoff)) &&
          (d.quoteId ? access.quote(d) : access.lead({ repId: d.repId, company: d.company, createdBy: leadById(d.id)?.createdBy })) &&
          (!filters.rep || d.repId === filters.rep) &&
          matchesAmount(d.amount, (filters.amount || 'all') as AmountRange) &&
          (!filters.company || d.company === filters.company) &&
          (!filters.kind || (filters.kind === 'quote' ? !!d.quoteId : !d.quoteId)) &&
          (!filters.age || d.days > Number(filters.age)) &&
          (!q || matchesQuery(d, q)),
      ),
    [deals, scope, access, filters, cutoff, q], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const inColumn = (col: ColumnId) => visible.filter((d) => d.col === col).sort((a, b) => a.days - b.days || b.amount - a.amount)
  // Old imported quotes stay in their column (view and download only).
  const canDrag = (d: { quoteId?: string }) => !d.quoteId || (status.canChange && !quoteById(d.quoteId)?.legacy)
  /** The client's (quote) or the lead's phone, for the card's call button. */
  const phoneOf = (d: { id: string; quoteId?: string }) => (d.quoteId ? clientById(quoteById(d.quoteId)?.clientId)?.phone : findLead(d.id)?.phone) || ''
  /** Search: name, quote number, work, phone (digits) and city / address. */
  function matchesQuery(d: (typeof deals)[number], needle: string) {
    const quote = d.quoteId ? quoteById(d.quoteId) : undefined
    const lead = d.quoteId ? undefined : findLead(d.id)
    const text = [d.name, d.no, d.work, quote?.city, lead?.city, lead?.email].filter(Boolean).join(' ').toLowerCase()
    if (text.includes(needle)) return true
    const digits = needle.replace(/\D/g, '')
    return digits.length >= 3 && phoneOf(d).replace(/\D/g, '').includes(digits)
  }

  const move = async (id: string, col: ColumnId) => {
    const deal = deals.find((d) => d.id === id)
    if (!deal || deal.col === col) return
    if (!deal.quoteId) {
      if (API_MODE) {
        if (col !== 'lead' && col !== 'visite') {
          toast(t('Créez la soumission à partir du lead pour le faire avancer.'))
          return
        }
        try {
          await updateLeadApi(id, { status: col === 'visite' ? 'RDV réservé' : 'Qualifié' })
          toast(`${deal.name} → ${t(COLUMNS.find((c) => c.id === col)!.label)}`)
        } catch (e) {
          toast(errorMessage(e))
        }
        return
      }
      setLeadMoves((m) => ({ ...m, [id]: col }))
      toast(`${deal.name} → ${t(COLUMNS.find((c) => c.id === col)!.label)}`)
      return
    }
    if (!QUOTE_COLUMNS.includes(col)) {
      toast(t('Une soumission ne peut pas revenir à l’étape lead ou visite.'))
      return
    }
    // Refusé asks the reason, Signé asks to confirm; cancelling leaves the card where it was.
    await status.change(deal.quoteId, COLUMN_STATUS[col])
  }

  if (load !== 'ready') {
    return (
      <Page wide>
        <PageHeader title={t('Leads')} actions={viewSwitch} />
        <div className="bg-white rounded-xl shadow-card">{load === 'loading' ? <Loading /> : <ErrorState title={t('Impossible de charger le pipeline')} onRetry={() => setAttempt((a) => a + 1)} />}</div>
      </Page>
    )
  }

  // Count and total of each column: the summary's when there is one, else the cards'.
  const totals = summary ? statusTotals(summary) : null
  const colStats = (col: ColumnId): { count: number; amount: number } => {
    if (!summary || !totals) {
      const items = inColumn(col)
      return { count: items.length, amount: items.reduce((n, d) => n + d.amount, 0) }
    }
    const isLeadCol = col === 'lead' || col === 'visite'
    if (filters.kind && (filters.kind === 'lead') !== isLeadCol) return { count: 0, amount: 0 }
    if (col === 'lead') return { count: summary.leads.new + summary.leads.contacted + summary.leads.qualified, amount: 0 }
    if (col === 'visite') return { count: summary.leads.appointment_booked, amount: 0 }
    const labels = [...totals.byLabel.keys()].filter((l) => columnForStatus(l) === col)
    return { count: totals.count(labels), amount: totals.amount(labels) }
  }
  const openTotal = COLUMNS.filter((c) => c.id !== 'signe' && c.id !== 'refuse').reduce((n, c) => n + colStats(c.id).amount, 0)
  const reps = REPS.filter((r) => r.company !== 'all' && (scope === 'all' || r.company === scope))
  const filterFields: FilterField[] = [
    ...(viewAll && reps.length > 1 ? [{ key: 'rep', label: 'Représentant', all: 'Tous les représentants', options: reps.map((r) => ({ value: r.id, label: r.name })) }] : []),
    { key: 'amount', label: 'Montant', all: 'Tous les montants', options: AMOUNT_RANGES.filter((r) => r.value !== 'all').map((r) => ({ value: r.value, label: t(r.label) })) },
    ...(scope === 'all' ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.map((c) => ({ value: c.id, label: c.name })) }] : []),
    { key: 'kind', label: 'Type', all: 'Leads et soumissions', options: [{ value: 'lead', label: t('Leads') }, { value: 'quote', label: t('Soumissions') }] },
    { key: 'age', label: "Temps dans l'étape", all: 'Toute durée', options: [{ value: '7', label: t('Plus de 7 jours') }, { value: '30', label: t('Plus de 30 jours') }, { value: '90', label: t('Plus de 90 jours') }] },
  ]
  const columns = COLUMNS.filter((c) => c.id !== 'refuse' || showRefused)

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
            <p className="text-lg font-semibold tnum text-tone-good-ink">{shownMoney(colStats('signe').amount)}</p>
          </div>
        </div>
      </div>
      <FilterChips fields={filterFields} value={filters} onChange={setFilters} />
      <div className="overflow-x-auto -mx-4 px-4 md:-mx-8 md:px-8 pb-2">
        <div className="flex gap-3 min-w-max items-start">
          {columns.map((col) => {
            const items = inColumn(col.id)
            const { count, amount: total } = colStats(col.id)
            const shownCards = expanded[col.id] ? items : items.slice(0, PAGE_SIZE)
            const hidden = items.length - shownCards.length
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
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
                <div className={cn('h-1 shrink-0', STAGE_TONE[col.id].bar)} />
                <div className="px-3 pt-2.5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink flex items-center gap-2 min-w-0">
                      <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', STAGE_TONE[col.id].bar)} />
                      <span className="truncate">{t(col.label)}</span>
                      <span className={cn('text-2xs font-bold px-1.5 rounded-full tnum', STAGE_TONE[col.id].soft, STAGE_TONE[col.id].ink)}>{waiting ? '…' : count}</span>
                    </p>
                    <p className="text-xs font-semibold tnum text-ink-secondary shrink-0">{shownMoney(total)}</p>
                  </div>
                  <p className="text-2xs text-ink-mute mt-0.5 truncate">{t(col.hint)}</p>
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
                      onClick={() => (d.quoteId ? navigate(`/soumissions/${d.quoteId}`) : navigate(`/leads/${d.id}`))}
                      className={cn('relative bg-white rounded-lg shadow-card border-l-[3px] p-3 hover:shadow-elevated transition-shadow', STAGE_TONE[d.col].edge, canDrag(d) ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer', dragId === d.id && 'opacity-40')}
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-ink truncate" title={d.name}>
                            {d.name}
                          </p>
                          <p className="text-2xs text-ink-mute truncate">
                            <span className="tnum">{d.no === 'Lead' ? t('Lead') : d.no}</span>
                            {d.quoteId && quoteById(d.quoteId)?.legacy && <OldBadge className="ml-1" />}
                            {d.work ? ` · ${t(d.work)}` : ''}
                          </p>
                        </div>
                        {/* Always visible (no hover overlay): call and text the client. */}
                        <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {phoneOf(d) && (
                            <a href={`tel:${phoneOf(d).replace(/[^\d+]/g, '')}`} draggable={false} className="w-7 h-7 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary" aria-label={t('Appeler {name}', { name: d.name })} title={phoneOf(d)}>
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            draggable={false}
                            onClick={() => setCompose({ kind: 'sms', ctx: { name: d.name, first: d.name.split(' ')[0], quoteNo: d.no === 'Lead' ? undefined : d.no, company: companyById(d.company).name, companyId: d.company, rep: signerName(d.repId), lang: clientLang(clientById(quoteByNo(d.no)?.clientId)), contact: smsContact(d.quoteId ? { clientId: quoteByNo(d.no)?.clientId } : { leadId: d.id }) } })}
                            className="w-7 h-7 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary"
                            aria-label={t('Texto à {name}', { name: d.name })}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {d.col === 'refuse' && d.reason && <p className="text-2xs text-tone-critical-ink mt-1.5 truncate" title={t(d.reason)}>{t(d.reason)}</p>}
                      {d.paused && d.col !== 'signe' && d.col !== 'refuse' && (
                        <p className="mt-1.5 inline-flex items-center gap-1 text-2xs font-semibold text-tone-warn-ink bg-tone-warn-soft rounded px-1.5 py-0.5">
                          <Pause className="w-3 h-3" />
                          {t('Relance en pause')}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 mt-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <RepAvatar id={d.repId} size="xs" />
                          <span className="text-2xs text-ink-mute truncate max-w-[6rem]">{repById(d.repId)?.first ?? t('Non assigné')}</span>
                          <span className={cn('text-2xs font-semibold px-1.5 py-0.5 rounded-full tnum shrink-0', ageTone(d.days))} title={t("Jours dans l'étape")}>
                            {t('{n} j', { n: d.days })}
                          </span>
                        </div>
                        <p className="text-sm font-semibold tnum text-ink shrink-0">
                          {d.no === 'Lead' ? (d.amount ? '≈ ' + money(d.amount, false) : '—') : money(d.amount, false)}
                        </p>
                      </div>
                    </article>
                  ))}
                  {hidden > 0 && (
                    <button onClick={() => setExpanded((m) => ({ ...m, [col.id]: true }))} className="w-full btn btn-xs btn-ghost justify-center">
                      {t('Afficher {n} de plus', { n: hidden })}
                    </button>
                  )}
                  {items.length === 0 && <p className="text-xs text-ink-faint text-center py-6 border-2 border-dashed border-hairline-strong rounded-lg">{t('Vide')}</p>}
                </div>
              </div>
            )
          })}
          {!showRefused && (
            <button onClick={() => setShowRefused(true)} className="w-12 shrink-0 self-stretch rounded-xl bg-stone/60 hover:bg-stone flex flex-col items-center py-3 gap-2 text-ink-mute" aria-label={t('Afficher Refusé')}>
              <ChevronRight className="w-4 h-4" />
              <span className="text-xs font-semibold [writing-mode:vertical-rl]">{t('Refusé')} · {waiting ? '…' : colStats('refuse').count}</span>
            </button>
          )}
          {showRefused && (
            <button onClick={() => setShowRefused(false)} className="btn btn-xs btn-ghost self-start mt-3">
              <ChevronDown className="w-3.5 h-3.5 rotate-90" />
              {t('Masquer')}
            </button>
          )}
        </div>
      </div>
      {status.dialog}
      <ComposeDrawer kind={compose?.kind ?? null} ctx={compose?.ctx ?? {}} onClose={() => setCompose(null)} />
    </Page>
  )
}
