import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Ban, Download, Eye, FileSearch, Hourglass, Mail, MapPin, MessageSquare, PenLine, Percent, Plus, Search, Settings2, Tags, Trash2, UserCog, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { MultiSelect } from '../components/multi-select'
import { ComposeDrawer, type MessageCtx, type MessageKind, smsContact } from '../components/messaging'
import { StatusPicker } from '../components/quote-shared'
import { followUpState, useChangeStatus } from '../components/quote-status'
import { ErrorState, SkeletonRows, confirmAction } from '../components/states'
import { Avatar, CompanyBadge, Empty, OldBadge, Page, PageHeader, RepAvatar, Stat, StatusBadge, Tabs, SortIcon } from '../components/ui'
import { inScope, useApp } from '../context/AppContext'
import { COMPANIES, QUOTES, REPS, SOURCES, TODAY, clientById, clientLang, companyById, fullName, repById } from '../data/mock'
import { internalNote, marginPct, shortDate } from '../data/quote-builder'
import { LEAD_SOURCES, STATUS_DEFS } from '../data/settings'
import { styleLabel } from '../data/status-style'
import { companyReps, scopeReps } from '../data/reps'
import { isLegacyQuote, removeQuotes, request, setFollowUpPaused, useStore, type QuoteStatusRecord } from '../data/store'
import { t } from '../i18n'
import { API_MODE } from '../api/config'
import { errorMessage } from '../api/http'
import { PICKABLE_STATUSES, STATUS_API } from '../api/mappers'
import { fetchAll, rowsOf, useRemoteList, type ListQuery } from '../data/remote-list'
import { deleteQuotes, updateQuote } from '../data/actions'
import { cacheQuote, companyUuid, roleIn } from '../data/api-sync'
import * as api from '../api/endpoints'
import { isOldMigrated, statusTotals, summaryPending, usePipelineSummary } from '../data/pipeline-summary'
import { openCreate } from '../lib/create'
import { toast } from '../lib/toast'
import { MenuButton } from '../components/menu'
import { Pagination, usePagination } from '../components/pagination'
import { SortMenu } from '../components/sort-menu'
import { cn, money, moneyShort, num, pct } from '../lib/utils'

type Q = QuoteStatusRecord
type View = 'all' | 'mine' | 'callback' | 'opened' | 'signed'
/** Wide screens (2xl and up): room for the « Courriel » and « Compagnie » columns. Below, the table drops them (the
 * company goes under the client's name, e-mail stays one click away in the row's actions) so it fits without scrolling. */
const WIDE = '(min-width: 1536px)'
const subscribeWide = (cb: () => void) => {
  const m = window.matchMedia(WIDE)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches)

type SortKey = 'no' | 'date' | 'client' | 'amount' | 'margin' | 'status' | 'views' | 'next'
type Dir = 'asc' | 'desc'

const PENDING = ['En soumission', 'À rappeler', 'Rappel courriel envoyé', 'Client va nous rappeler', 'En cours']

/** Statuses a tab asks the server for (undefined: any). */
const VIEW_STATUSES: Partial<Record<View, string[]>> = {
  callback: ['À rappeler', 'Rappel courriel envoyé'],
  opened: ['En soumission', 'À rappeler', 'Rappel courriel envoyé', 'Client va nous rappeler'],
  signed: ['Signé'],
}
/** UI statuses → the server's (« En cours » is also the status of quotes never set: none). */
const apiStatuses = (names: string[]) => [...new Set(names.flatMap((n) => (n === 'En cours' ? ['in_progress', 'none'] : STATUS_API[n] ? [STATUS_API[n]] : [])))]

const VIEWS: { value: View; label: string; test: (q: Q, me?: string) => boolean }[] = [
  { value: 'all', label: 'Toutes', test: () => true },
  { value: 'mine', label: 'Mes soumissions', test: (q, me) => q.repId === me },
  { value: 'callback', label: 'À rappeler', test: (q) => q.status === 'À rappeler' || q.status === 'Rappel courriel envoyé' },
  { value: 'opened', label: 'Ouvertes par le client', test: (q) => q.views > 0 && ['En soumission', 'À rappeler', 'Rappel courriel envoyé', 'Client va nous rappeler'].includes(q.status) },
  { value: 'signed', label: 'Signées', test: (q) => q.status === 'Signé' },
]

/** Direction used the first time a column is sorted. */
const DEFAULT_DIR: Record<SortKey, Dir> = { no: 'desc', date: 'desc', client: 'asc', amount: 'desc', margin: 'desc', status: 'asc', views: 'desc', next: 'asc' }

/** Same folding as the mockup's inline search normaliser. */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const clientName = (q: Q) => {
  const c = clientById(q.clientId)
  return c ? (c.company ?? fullName(c)) : '—'
}

function followUpCell(q: Q) {
  const f = followUpState(q)
  return !API_MODE || f.kind === 'stopped' || f.kind === 'draft' ? f.label : ''
}

/** CSV download of the given quotes (cost columns only with `quotes.costs`). */
function exportCsv(rows: Q[], withCosts: boolean) {
  const head = [t('No'), t('Date'), t('Client'), t('Compagnie'), t('Représentant'), t('Statut'), t('Montant'), ...(withCosts ? [t('Coûtant'), t('Marge')] : []), t('Source'), t('Ville'), t('Suivi'), t('Raison du refus')]
  const cell = (v: string | number) => {
    const s = String(v ?? '')
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = rows.map((q) =>
    [
      q.no,
      q.date,
      clientName(q),
      companyById(q.company).name,
      repById(q.repId)?.name ?? '',
      t(q.status),
      q.amount,
      ...(withCosts ? (Number.isNaN(marginPct(q)) ? ['', ''] : [q.cost, Math.round(marginPct(q) * 10) / 10]) : []),
      t(q.source),
      q.city,
      // API mode: the list row only says whether the sequence was stopped (or not sent yet); the planned steps would
      // need one call per quote, so the cell is left empty otherwise.
      followUpCell(q),
      q.refusalReason ? t(q.refusalReason) : '',
    ]
      .map(cell)
      .join(','),
  )
  const blob = new Blob(['﻿' + [head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `soumissions-${TODAY}.csv`
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast(t('Export CSV de {n} soumissions', { n: num(rows.length) }))
}

/** Soumissions list (mockup: `o4`). */
export default function Quotes() {
  const navigate = useNavigate()
  const version = useStore()
  const { scope } = useApp()
  const { user, can } = useAuth()
  const viewAll = can('quotes.viewAll')
  const costs = can('quotes.costs')
  const canDeleteAny = can('delete')
  const access = useAccess()
  const me = user?.repId
  const myCompanies = useMemo(() => user?.companies ?? [], [user])
  const [params] = useSearchParams()
  const forceError = params.get('erreur') === '1'
  // ?vue=callback / ?vue=opened: the tab to open (the « Voir tout » links of the Today page, QA #18).
  const startView = params.get('vue')

  const [view, setView] = useState<View>(() => (VIEWS.some((v) => v.value === startView) ? (startView as View) : 'all'))
  const [query, setQuery] = useState('')
  const [dq, setDq] = useState('')
  const [statuses, setStatuses] = useState<string[]>([])
  const [company, setCompany] = useState('all')
  const [rep, setRep] = useState('all')
  const [source, setSource] = useState('all')
  /** 'logicia': only the quotes imported from Logicia; 'new': only those made in the app. */
  const [origin, setOrigin] = useState<'all' | 'logicia' | 'new'>('all')
  const originOk = (q: Q) => origin === 'all' || (origin === 'logicia' ? !!q.legacy : !q.legacy)
  const [period, setPeriod] = useState('90')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // null: the list's own order (newest first), no column marked. A header click sorts by it, a second reverses.
  const [sort, setSort] = useState<{ key: SortKey; dir: Dir } | null>(null)
  const [compose, setCompose] = useState<{ kind: MessageKind; ctx: MessageCtx } | null>(null)
  const [bulkStatusOpen, setBulkStatusOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // API mode: the lists are already in memory (cached on this device and refreshed in the background).
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>(API_MODE ? 'ready' : 'loading')
  const bulk = useChangeStatus({ via: 'liste' })

  // Debounce typing so the list doesn't reload on every key.
  useEffect(() => {
    const id = window.setTimeout(() => setDq(query), 250)
    return () => window.clearTimeout(id)
  }, [query])

  // Simulated fetch on first load and whenever the filters change (`?erreur=1` fails the first try).
  const filterKey = JSON.stringify([view, dq, statuses, company, rep, source, origin, period, scope])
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
  }, [filterKey, attempt, forceError])

  // With the server: the quotes of this tab and these filters, a page at a time (status, company, rep, period and
  // search are read by the server; « Source » filters the rows read). Demo: every quote, filtered here.
  const serverQuery = useMemo((): ListQuery | null => {
    if (!API_MODE) return null
    const tab = VIEW_STATUSES[view]
    const picked = statuses.length ? (tab ? statuses.filter((x) => tab.includes(x)) : statuses) : tab
    if (picked && !picked.length) return null
    const from = period === 'all' ? undefined : new Date(new Date(TODAY + 'T12:00').getTime() - Number(period) * 864e5).toLocaleDateString('en-CA')
    const co = scope === 'all' ? (company !== 'all' ? company : undefined) : scope
    return {
      company: co ? companyUuid(co) : undefined,
      rep: view === 'mine' ? me : rep !== 'all' ? rep : undefined,
      status: picked ? apiStatuses(picked).join(',') : undefined,
      opened: view === 'opened' || undefined,
      from,
      search: dq.trim() || undefined,
    }
  }, [view, statuses, period, company, scope, rep, me, dq]) // eslint-disable-line react-hooks/exhaustive-deps
  const remote = useRemoteList('quotes', serverQuery)
  const emptyQuery = API_MODE && !serverQuery
  const scoped = useMemo(
    // Without `quotes.viewAll` a rep sees only their own quotes (always within their companies).
    () => (emptyQuery ? [] : ((remote.enabled ? remote.rows : QUOTES) as Q[])).filter((q) => inScope(scope, q.company) && access.quote(q)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, scope, myCompanies, viewAll, me, remote.rows, emptyQuery],
  )
  const group = scope === 'all'
  const wide = useWide()
  const views = VIEWS.filter((v) => v.value !== 'mine' || viewAll)

  const results = useMemo(() => {
    const test = VIEWS.find((v) => v.value === view)!.test
    const q = fold(dq.trim())
    const statusRank = (s: string) => STATUS_DEFS.findIndex((d) => d.name === s)
    const cmp: Record<SortKey, (a: Q, b: Q) => number> = {
      no: (a, b) => a.no.localeCompare(b.no, undefined, { numeric: true }),
      date: (a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no),
      client: (a, b) => clientName(a).localeCompare(clientName(b)),
      amount: (a, b) => a.amount - b.amount,
      margin: (a, b) => (Number.isNaN(marginPct(a)) ? -1e9 : marginPct(a)) - (Number.isNaN(marginPct(b)) ? -1e9 : marginPct(b)),
      status: (a, b) => statusRank(a.status) - statusRank(b.status),
      views: (a, b) => a.views - b.views,
      next: (a, b) => (followUpState(a).date ?? '9999').localeCompare(followUpState(b).date ?? '9999'),
    }
    const order = sort ?? { key: 'date' as SortKey, dir: 'desc' as Dir }
    const sign = order.dir === 'asc' ? 1 : -1
    return scoped
      .filter((x) => {
        if (
          !test(x, me) ||
          (statuses.length && !statuses.includes(x.status)) ||
          (group && company !== 'all' && x.company !== company) ||
          (rep !== 'all' && x.repId !== rep) ||
          (source !== 'all' && x.source !== source) ||
          !originOk(x) ||
          (period !== 'all' && (new Date(TODAY).getTime() - new Date(x.date).getTime()) / 864e5 > Number(period))
        )
          return false
        if (q && !remote.enabled) {
          const c = clientById(x.clientId)
          const haystack = fold(`${x.no} ${c ? fullName(c) : ''} ${c?.company ?? ''} ${c?.no ?? ''} ${c?.street ?? ''} ${c?.city ?? x.city} ${c?.postal ?? ''} ${x.workType} ${c?.phone ?? ''} ${c?.mobile ?? ''} ${c?.email ?? ''} ${internalNote(x)}`)
          const digits = q.replace(/\D/g, '')
          const phones = `${c?.phone ?? ''} ${c?.mobile ?? ''}`.replace(/\D/g, '')
          if (!haystack.includes(q) && !(digits.length >= 3 && phones.includes(digits))) return false
        }
        return true
      })
      .sort((a, b) => sign * cmp[order.key](a, b) || b.no.localeCompare(a.no))
  }, [scoped, view, dq, statuses, company, rep, source, origin, period, sort, group, me, remote.enabled]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pagination: back to page 1 whenever filters or sort change.

  // Counts and amounts by status from GET /pipeline/summary (final at once, instead of counting the list while it
  // downloads). The server leaves out imported quotes older than a year; this page lists them, so the ones in the
  // list are added back. Views and margins are not in the summary: those still come from the list.
  // QA #29: the summary takes the list's company, rep, period and search, so the cards and tab counts follow them.
  const listCo = scope !== 'all' ? scope : company !== 'all' ? company : undefined
  const scopeUuid = listCo ? companyUuid(listCo) : undefined
  const listFrom = period === 'all' ? undefined : new Date(new Date(TODAY + 'T12:00').getTime() - Number(period) * 864e5).toLocaleDateString('en-CA')
  const sumFilters = { search: dq.trim() || undefined, from: listFrom }
  const summary = usePipelineSummary(API_MODE ? { company: scopeUuid, rep: rep !== 'all' ? rep : undefined, ...sumFilters } : null)
  const mineSummary = usePipelineSummary(API_MODE && viewAll && me ? { company: scopeUuid, rep: me, ...sumFilters } : null)
  /** The statuses filter, applied to a tab's statuses (no filter: all of them). */
  const picked = (labels?: string[]) => (statuses.length ? (labels ? labels.filter((l) => statuses.includes(l)) : statuses) : labels)
  /** Filters the summary can't follow (they are applied to the rows in memory). */
  const localOnly = source !== 'all' || origin !== 'all'
  const totals = useMemo(() => {
    if (!summary) return null
    const before = summary.excluded_old_migrated.before
    const old = scoped.filter((q) => isOldMigrated(q, before))
    return {
      all: statusTotals(summary, old),
      mine: mineSummary ? statusTotals(mineSummary, old.filter((q) => q.repId === me)) : null,
    }
  }, [summary, mineSummary, scoped, me])
  /** « … » until the summary arrives, while the list is still downloading (its own counts would be partial). */
  const waiting = summaryPending(true, summary)
  const listTotal = (): number | undefined => {
    // The summary counts a tab's statuses whatever the period; only without other filters is it this list's total.
    if (!totals || localOnly) return undefined
    if (view === 'all') return totals.all.count(picked())
    if (view === 'signed') return totals.all.count(picked(['Signé']))
    if (view === 'callback') return totals.all.count(picked(['À rappeler', 'Rappel courriel envoyé']))
    return undefined
  }
  const { items: page, pager } = usePagination(results, `${filterKey}|${sort?.key ?? ''}${sort?.dir ?? ''}`, {
    // QA #25: the server's count of this list (all pages, same filters) first.
    remote: remote.enabled ? { hasMore: remote.hasMore, loadMore: remote.loadMore, total: remote.total ?? listTotal() } : undefined,
  })
  /** A tab's count: the summary's for the status-based tabs, else the list's. */
  const viewCount = (v: (typeof VIEWS)[number]): number | string => {
    if (waiting && v.value !== 'opened') return '…'
    if (totals && !localOnly) {
      if (v.value === 'all') return totals.all.count(picked())
      if (v.value === 'signed') return totals.all.count(picked(['Signé']))
      if (v.value === 'callback') return totals.all.count(picked(['À rappeler', 'Rappel courriel envoyé']))
      if (v.value === 'mine' && totals.mine) return totals.mine.count(picked())
    }
    // With the server, a tab the summary does not count shows no number (the rows read are only part of it).
    if (remote.enabled) return ''
    return scoped.filter((q) => v.test(q, me)).length
  }

  const pending = scoped.filter((q) => PENDING.includes(q.status))
  const closed = scoped.filter((q) => ['Signé', 'Payé', 'Terminé', 'Refusé'].includes(q.status))
  const pendingAmount = totals ? totals.all.amount(PENDING) : pending.reduce((n, q) => n + q.amount, 0)
  const signRate = totals
    ? totals.all.count() ? (totals.all.count(['Signé', 'Payé', 'Terminé']) / totals.all.count()) * 100 : 0
    : scoped.length ? (closed.filter((q) => q.status !== 'Refusé').length / scoped.length) * 100 : 0
  const openedList = useRemoteList(
    'quotes',
    // Same company, rep, period and search as the list (QA #29).
    API_MODE ? { company: scopeUuid, rep: viewAll ? (rep !== 'all' ? rep : undefined) : me, opened: true, status: apiStatuses(PENDING).join(','), ...sumFilters } : null,
    { limit: 200 },
  )
  const openedNoReply: number | string = openedList.enabled ? (openedList.loading ? '…' : openedList.rows.length + (openedList.hasMore ? '+' : '')) : pending.filter((q) => q.views > 0).length
  // Demo only: with the server the list loads page by page and no server total gives the margin, so an average of
  // the rows loaded so far would change as you scroll. The tile is left out in API mode.
  const showMargin = costs && !API_MODE
  const withCost = scoped
  const costAmount = withCost.reduce((n, q) => n + q.amount, 0)
  const avgMargin = costAmount ? ((costAmount - withCost.reduce((n, q) => n + q.cost, 0)) / costAmount) * 100 : 0

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const selectedQuotes = scoped.filter((q) => selected.has(q.id))
  // Follow-ups run on their own (Paramètres → Suivis automatiques); the list can only stop them on chosen quotes.
  const stopSelected = async () => {
    if (!API_MODE) {
      selectedQuotes.forEach((q) => followUpState(q).kind === 'next' && setFollowUpPaused(q.id, true))
      toast(t('Relances arrêtées pour {n} soumissions', { n: selectedQuotes.length }))
      return
    }
    // POST /quotes/:id/follow-ups/stop ends the sequence for good. Old imported quotes are read-only, and the ones
    // already stopped are left alone.
    const targets = selectedQuotes.filter((q) => !q.legacy && followUpState(q).kind !== 'stopped')
    if (!targets.length) {
      toast(t('Aucune relance à arrêter dans la sélection'))
      return
    }
    const ok = await confirmAction({
      title: t('Arrêter les relances de {n} soumissions?', { n: targets.length }),
      body: t('Les relances automatiques prévues ne seront pas envoyées.'),
      confirmLabel: t('Arrêter les relances'),
      danger: true,
    })
    if (!ok) return
    const results = await Promise.allSettled(targets.map((q) => api.stopQuoteFollowUps(q.id).then(() => api.getQuote(q.id).then(cacheQuote, () => undefined))))
    const done = results.filter((r) => r.status === 'fulfilled').length
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    toast(failed ? t('Relances arrêtées pour {n} soumissions sur {total} : {error}', { n: done, total: targets.length, error: errorMessage(failed.reason) }) : t('Relances arrêtées pour {n} soumissions', { n: done }))
  }
  // Representatives the selection can go to: in API mode, those of every selected quote's company.
  const assignChoices = (() => {
    const companies = [...new Set(selectedQuotes.map((q) => q.company))]
    if (!API_MODE || !companies.length) return companies.length === 1 ? companyReps(companies[0]) : scopeReps(scope)
    const [first, ...rest] = companies.map((c) => companyReps(c))
    return first.filter((r) => rest.every((list) => list.some((x) => x.id === r.id)))
  })()
  const assignSelected = async (repId: string) => {
    const name = assignChoices.find((r) => r.id === repId)?.name ?? ''
    if (!API_MODE) {
      toast(t('Assignées à {name}', { name }))
      return
    }
    const targets = selectedQuotes.filter((q) => !isLegacyQuote(q.id) && q.repId !== repId)
    if (!targets.length) {
      toast(t('Aucune soumission à réassigner dans la sélection'))
      return
    }
    const results = await Promise.allSettled(targets.map((q) => updateQuote(q.id, { assigned_user_id: repId })))
    const done = results.filter((r) => r.status === 'fulfilled').length
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) toast(t('{n} soumissions sur {total} assignées à {name} : {error}', { n: done, total: targets.length, name, error: errorMessage(failed.reason) }))
    else toast(t('{n} soumissions assignées à {name}', { n: done, name }))
  }
  // API mode: deleting is for admins of the quote's company (roles are per company).
  const canDelete = canDeleteAny && (!API_MODE || selectedQuotes.every((q) => roleIn(q.company) === 'admin'))
  const allSelected = page.length > 0 && page.every((q) => selected.has(q.id))
  const ctxFor = (q: Q): MessageCtx => {
    const c = clientById(q.clientId)
    return { name: clientName(q), first: c?.first, quoteNo: q.no, company: companyById(q.company).name, rep: repById(q.repId)?.first, lang: clientLang(c), contact: smsContact({ clientId: q.clientId }) }
  }
  const clearFilters = () => {
    setStatuses([])
    setCompany('all')
    setRep('all')
    setSource('all')
    setOrigin('all')
    setPeriod('90')
    setQuery('')
    setDq('')
  }
  // Export: with the server, every quote of the list (read now, 200 a page), with the same filters and order.
  const [exporting, setExporting] = useState(false)
  const exportAll = async () => {
    if (!remote.enabled || !serverQuery || !remote.hasMore) return exportCsv(results, costs)
    setExporting(true)
    try {
      const all = rowsOf('quotes', await fetchAll('quotes', serverQuery)) as Q[]
      const shown = new Set(results.map((q) => q.id))
      const loaded = new Set(scoped.map((q) => q.id))
      // The rows read before were filtered here (source…): the others go through the same filters.
      exportCsv(all.filter((q) => shown.has(q.id) || (!loaded.has(q.id) && (source === 'all' || q.source === source) && originOk(q) && access.quote(q))), costs)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setExporting(false)
    }
  }
  const filtered = statuses.length || company !== 'all' || rep !== 'all' || source !== 'all' || origin !== 'all' || period !== '90' || query
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: DEFAULT_DIR[key] }))
  const deleteSelected = async () => {
    const ids = [...selected]
    const ok = await confirmAction({
      title: ids.length > 1 ? t('Supprimer {n} soumissions?', { n: ids.length }) : t('Supprimer cette soumission?'),
      body: t('Cette action est définitive. Les relances prévues seront annulées.'),
      confirmLabel: t('Supprimer'),
      danger: true,
    })
    if (!ok) return
    if (API_MODE) {
      try {
        await deleteQuotes(ids)
      } catch (e) {
        toast(errorMessage(e))
        setSelected(new Set([...selected].filter((id) => QUOTES.some((q) => q.id === id))))
        return
      }
    } else removeQuotes(ids)
    setSelected(new Set())
    toast(ids.length > 1 ? t('{n} soumissions supprimées', { n: ids.length }) : t('Soumission supprimée'))
  }

  // The panel's single-choice fields; '' = the default (all, or the last 90 days for the period).
  const repChoices = API_MODE ? scopeReps(scope) : REPS.filter((r) => r.id !== 'hpe' && (group || r.company === scope))
  const filterFields: FilterField[] = [
    ...(group && myCompanies.length > 1 ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.filter((c) => myCompanies.includes(c.id)).map((c) => ({ value: c.id as string, label: c.name })) }] : []),
    ...(viewAll ? [{ key: 'rep', label: 'Représentant', all: 'Tous les représentants', options: repChoices.map((r) => ({ value: r.id, label: r.name })) }] : []),
    { key: 'source', label: 'Source', all: 'Toutes les sources', options: (API_MODE ? LEAD_SOURCES.map((x) => x.name) : SOURCES).map((x) => ({ value: x, label: t(x) })) },
    // Read from the loaded rows, like « Source » (the server has no such filter): more load as you page.
    { key: 'origin', label: 'Origine', all: 'Toutes les soumissions', options: [{ value: 'logicia', label: t('Logicia (importées)') }, { value: 'new', label: t('Créées dans Centrale') }] },
    { key: 'period', label: 'Créé le', all: '90 derniers jours', options: [{ value: '7', label: t('7 derniers jours') }, { value: '30', label: t('30 derniers jours') }, { value: 'all', label: t('Depuis 2015') }] },
  ]
  const filterValues: FilterValues = { company: company === 'all' ? '' : company, rep: rep === 'all' ? '' : rep, source: source === 'all' ? '' : source, origin: origin === 'all' ? '' : origin, period: period === '90' ? '' : period }
  const applyFilterValues = (v: FilterValues) => {
    setCompany(v.company || 'all')
    setRep(v.rep || 'all')
    setSource(v.source || 'all')
    setOrigin((v.origin as 'logicia' | 'new') || 'all')
    setPeriod(v.period || '90')
  }

  const sortHead = (k: SortKey, children: string, className?: string) => (
    <th className={cn('th px-2.5', className)} aria-sort={sort?.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => sortBy(k)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === k && 'text-ink')}>
        {children}
        <SortIcon dir={sort?.key === k ? sort.dir : null} />
      </button>
    </th>
  )

  return (
    <Page className="lg:max-w-none">
      <PageHeader
        title={viewAll ? t('Soumissions') : t('Vos soumissions')}
        actions={
          <>
            <button className="btn btn-sm btn-secondary" disabled={!results.length || exporting} onClick={() => void exportAll()}>
              <Download className="w-4 h-4" />
              {t('Exporter')}
            </button>
            {can('quotes.edit') && (
              <button className="btn btn-sm btn-primary" onClick={() => openCreate('quote', scope === 'all' ? {} : { company: scope })}>
                <Plus className="w-4 h-4" />
                {t('Nouvelle soumission')}
              </button>
            )}
          </>
        }
      />
      <div className={cn('grid gap-3 md:gap-4', showMargin ? 'grid-cols-2 xl:grid-cols-4' : 'grid-cols-3')}>
        <Stat iconSide icon={Hourglass} label={t('En attente')} value={waiting ? '…' : moneyShort(pendingAmount)} />
        {/* QA #70: says what it measures (the group table divides by decided quotes only). */}
        <Stat iconSide icon={PenLine} label={t('Taux de signature')} value={waiting ? '…' : pct(signRate)} sub={period === 'all' && !dq.trim() && rep === 'all' ? t('signées ÷ toutes les soumissions, toutes périodes') : t('signées ÷ soumissions filtrées')} />
        <Stat iconSide icon={Eye} label={t('Ouvertes, sans réponse')} value={typeof openedNoReply === 'number' ? num(openedNoReply) : openedNoReply} />
        {showMargin && <Stat iconSide icon={Percent} label={t('Marge moyenne')} value={pct(avgMargin)} />}
      </div>
      {/* One line: views, search, filters (status, company, rep, source, period in one panel). */}
      <div className="flex flex-col xl:flex-row xl:items-center gap-3">
        <Tabs
          value={view}
          onChange={(v) => {
            setView(v)
            setSelected(new Set())
          }}
          tabs={views.map((v) => ({ value: v.value, label: t(v.label), count: viewCount(v) }))}
        />
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 xl:ml-auto xl:w-[28rem] min-w-0">
          <div className="relative basis-full sm:basis-auto sm:flex-1 min-w-0">
            <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9" aria-label={t('Rechercher une soumission')} />
          </div>
          <FilterPopover
            align="right"
            block
            className="flex-1 min-w-0 sm:flex-none"
            fields={filterFields}
            value={filterValues}
            onChange={applyFilterValues}
            extraActive={statuses.length ? 1 : 0}
            onResetExtra={() => setStatuses([])}
            extra={
              <div>
                <span className="label-caps block mb-1">{t('Statut')}</span>
                <MultiSelect values={statuses} onChange={setStatuses} options={STATUS_DEFS.map((s) => ({ value: s.name, label: styleLabel('quote', s.name) }))} allLabel={t('Tous les statuts')} className="w-full" />
              </div>
            }
          />
          {/* Cards (below xl) have no column headings to tap. */}
          <SortMenu
            className="flex-1 min-w-0 sm:flex-none xl:hidden"
            value={sort}
            onPick={sortBy}
            onClear={() => setSort(null)}
            options={[
              { key: 'date', label: t('Créé le') },
              { key: 'no', label: t('No') },
              { key: 'client', label: t('Client') },
              { key: 'amount', label: t('Montant') },
              ...(costs ? [{ key: 'margin' as const, label: t('Marge') }] : []),
              { key: 'status', label: t('Statut') },
              { key: 'views', label: t('Vues') },
            ]}
          />
        </div>
      </div>
      {(statuses.length > 0 || filterFields.some((f) => filterValues[f.key])) && (
        <div className="flex flex-wrap items-center gap-2">
          {statuses.length > 0 && (
            <span className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-primary-wash text-primary-press text-xs font-semibold">
              {t('Statut')} : {statuses.map((x) => t(x)).join(', ')}
              <button type="button" onClick={() => setStatuses([])} className="p-0.5 rounded-full hover:bg-white/60" aria-label={t('Retirer le filtre {name}', { name: t('Statut') })}>
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          )}
          <FilterChips fields={filterFields} value={filterValues} onChange={applyFilterValues} />
          {statuses.length > 0 && !filterFields.some((f) => filterValues[f.key]) && (
            <button type="button" onClick={() => setStatuses([])} className="text-xs font-semibold text-ink-mute hover:text-ink">
              {t('Tout effacer')}
            </button>
          )}
        </div>
      )}
      <div className="bg-white rounded-xl shadow-card overflow-hidden">
        {selected.size > 0 ? (
          <div className="px-4 py-2.5 bg-ink text-white flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold mr-2 tnum">{t(selected.size > 1 ? '{n} sélectionnées' : '{n} sélectionnée', { n: selected.size })}</span>
            {/* Phones: every action in one « Actions » menu (the row of buttons takes three lines there). */}
            <div className="md:hidden">
              <MenuButton
                label={t('Actions')}
                icon={Settings2}
                width="w-64"
                items={[
                  { label: t('Arrêter les relances'), icon: Ban, onSelect: () => void stopSelected() },
                  { label: t('Exporter'), icon: Download, onSelect: () => exportCsv(selectedQuotes, costs) },
                  ...(viewAll
                    ? assignChoices.map((r, i) => ({ label: t('Assigner à {name}', { name: r.name }), icon: UserCog, divider: i === 0, onSelect: () => void assignSelected(r.id) }))
                    : []),
                  ...(bulk.canChange
                    ? STATUS_DEFS.filter(({ name }) => !API_MODE || PICKABLE_STATUSES.includes(name)).map(({ name: st }, i) => ({
                        label: <StatusBadge status={st} />,
                        divider: i === 0,
                        onSelect: async () => {
                          if (await bulk.change([...selected], st)) setSelected(new Set())
                        },
                      }))
                    : []),
                  ...(canDelete ? [{ label: t('Supprimer'), icon: Trash2, danger: true, divider: true, onSelect: deleteSelected }] : []),
                ]}
              />
            </div>
            <div className="hidden md:contents">
            {bulk.canChange && (
              <div className="relative">
                <button className="btn btn-xs bg-white/10 hover:bg-white/20 text-white" onClick={() => setBulkStatusOpen((o) => !o)} aria-haspopup="menu" aria-expanded={bulkStatusOpen}>
                  <Tags className="w-3.5 h-3.5" />
                  {t('Statut')}
                </button>
                {bulkStatusOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setBulkStatusOpen(false)} />
                    <div role="menu" className="absolute left-0 top-full mt-1 z-50 w-60 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in">
                      {STATUS_DEFS.filter(({ name }) => !API_MODE || PICKABLE_STATUSES.includes(name)).map(({ name: s }) => (
                        <button
                          key={s}
                          role="menuitem"
                          className="w-full px-3 py-1.5 text-left hover:bg-sand"
                          onClick={async () => {
                            setBulkStatusOpen(false)
                            if (await bulk.change([...selected], s)) setSelected(new Set())
                          }}
                        >
                          <StatusBadge status={s} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            <button className="btn btn-xs bg-white/10 hover:bg-white/20 text-white" onClick={() => void stopSelected()}>
              <Ban className="w-3.5 h-3.5" />
              {t('Arrêter les relances')}
            </button>
            {viewAll && (
              <MenuButton
                label={t('Assigner')}
                align="left"
                width="w-56"
                triggerClassName="btn btn-xs bg-white/10 hover:bg-white/20 text-white"
                trigger={
                  <>
                    <UserCog className="w-3.5 h-3.5" />
                    {t('Assigner')}
                  </>
                }
                items={
                  assignChoices.length
                    ? assignChoices.map((r) => ({ label: r.name, onSelect: () => void assignSelected(r.id) }))
                    : [{ label: t('Aucun représentant commun'), disabled: true, onSelect: () => undefined }]
                }
              />
            )}
            <button className="btn btn-xs bg-white/10 hover:bg-white/20 text-white" onClick={() => exportCsv(selectedQuotes, costs)}>
              <Download className="w-3.5 h-3.5" />
              {t('Exporter')}
            </button>
            {canDelete && (
              <button className="btn btn-xs bg-white/10 hover:bg-tone-critical text-white" onClick={deleteSelected}>
                <Trash2 className="w-3.5 h-3.5" />
                {t('Supprimer')}
              </button>
            )}
            </div>
            <button className="ml-auto p-1 rounded hover:bg-white/10" aria-label={t('Désélectionner')} onClick={() => setSelected(new Set())}>
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="px-4 py-2.5 border-b border-hairline flex flex-wrap items-center gap-3 text-xs text-ink-mute">
            <span className="tnum">{load === 'ready' && !remote.loading ? (pager.total || results.length) > 1 ? t('{n} résultats', { n: num(pager.total || results.length) + (pager.more ? '+' : '') }) : t('{n} résultat', { n: num(results.length) }) : t('Chargement…')}</span>
          </div>
        )}
        {load === 'loading' || remote.loading ? (
          <SkeletonRows rows={8} />
        ) : load === 'error' || remote.error ? (
          <ErrorState title={t('Impossible de charger les soumissions')} onRetry={() => (remote.error ? remote.retry() : setAttempt((a) => a + 1))} />
        ) : results.length === 0 ? (
          // QA #28: a search, a filter or a tab other than « Toutes » that finds nothing says so (the server list can be
          // filtered while nothing is in memory yet).
          <Empty icon={FileSearch} title={scoped.length || filtered || dq || view !== 'all' ? t('Aucune soumission ne correspond à vos filtres') : t('Aucune soumission pour le moment')}>
            {scoped.length || filtered || dq || view !== 'all' ? (
              <>
                {t('Essayez un autre mot-clé ou retirez des filtres.')}
                {filtered ? (
                  <button onClick={clearFilters} className="btn btn-xs btn-secondary mt-3 mx-auto flex">
                    <X className="w-3.5 h-3.5" />
                    {t('Effacer les filtres')}
                  </button>
                ) : null}
              </>
            ) : (
              t('Les soumissions créées apparaîtront ici.')
            )}
          </Empty>
        ) : (
          <>
          <QuoteCards
            quotes={page}
            group={group}
            costs={costs}
            onOpen={(id) => navigate(`/soumissions/${id}`)}
            onText={(q) => setCompose({ kind: 'sms', ctx: ctxFor(q) })}
          />
          <div className="relative overflow-x-auto hidden xl:block">
            {/* Fixed layout: each column keeps its share of the width whatever the rows hold (« Client » takes the rest). */}
            {/* Fits the content area from xl (1280px) up: « Courriel » and « Compagnie » come in at 2xl. */}
            <table className="w-full table-fixed min-w-[940px]">
              {/* Short columns get a set width that fits their heading (never shared out, so headings can't run together on
                  a narrow screen); « Courriel » and « Compagnie » take a share of the width and « Client » the rest. */}
              <colgroup>
                <col style={{ width: '2.5rem' }} />
                {/* Room for the number (the « Logicia » tag sits under it). */}
                <col style={{ width: '6.5rem' }} />
                <col style={{ width: '6.5rem' }} />
                <col />
                {wide && <col style={{ width: '12%' }} />}
                {group && wide && <col style={{ width: '9%' }} />}
                <col style={{ width: '4.5rem' }} />
                <col style={{ width: '6rem' }} />
                {costs && <col style={{ width: '5.5rem' }} />}
                {/* QA #24: room for the longest status (« Rappel courriel envoyé », « Email reminder sent »). */}
                <col style={{ width: '12rem' }} />
                <col style={{ width: '5rem' }} />
                <col style={{ width: '5.5rem' }} />
              </colgroup>
              <thead className="bg-sand/60 border-b border-hairline">
                <tr>
                  <th className="th px-2.5 w-10">
                    <input type="checkbox" aria-label={t('Tout sélectionner')} checked={allSelected} onChange={() => setSelected((s) => { const next = new Set(s); page.forEach((q) => (allSelected ? next.delete(q.id) : next.add(q.id))); return next })} className="accent-[var(--color-primary)]" />
                  </th>
                  {sortHead('no', t('No'))}
                  {sortHead('date', t('Créé le'))}
                  {sortHead('client', t('Client'))}
                  {wide && <th className="th px-2.5">{t('Courriel')}</th>}
                  {group && wide && <th className="th px-2.5">{t('Compagnie')}</th>}
                  <th className="th px-2.5">{t('Repr.')}</th>
                  {sortHead('amount', t('Montant'), 'text-right')}
                  {costs && sortHead('margin', t('Marge'), 'text-right')}
                  {sortHead('status', t('Statut'))}
                  {sortHead('views', t('Vues'))}
                  {/* Pinned to the right edge: text, e-mail and open stay in view when the table scrolls sideways. */}
                  <th className="th px-2.5 w-0 sticky right-0 z-[1] bg-white shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.12)]">
                    <span className="absolute inset-0 bg-sand/60 pointer-events-none" aria-hidden />
                    <span className="sr-only">{t('Actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {page.map((q) => {
                  const margin = marginPct(q)
                  const note = internalNote(q)
                  return (
                    <tr key={q.id} onClick={() => navigate(`/soumissions/${q.id}`)} className={cn('group cursor-pointer hover:bg-sand/60 transition-colors', selected.has(q.id) && 'bg-primary-wash')}>
                      <td className="td px-2.5" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={t('Sélectionner {no}', { no: q.no })} checked={selected.has(q.id)} onChange={() => toggle(q.id)} className="accent-[var(--color-primary)]" />
                      </td>
                      <td className="td px-2.5 font-semibold text-ink tnum whitespace-nowrap">
                        {/* The « Logicia » tag goes under the number: beside it, it overflows the narrow column. */}
                        <span className="block">{q.no}</span>
                        {q.legacy && <OldBadge className="mt-0.5" />}
                      </td>
                      <td className="td px-2.5 text-xs text-ink-secondary tnum whitespace-nowrap">{shortDate(q.date)}</td>
                      <td className="td px-2.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar name={clientName(q)} size="sm" />
                          <div className="min-w-0">
                        <p className="font-semibold text-ink truncate max-w-[160px]">{clientName(q)}</p>
                        {(() => {
                          const c = clientById(q.clientId)
                          const address = [c ? [c.no, c.street].filter(Boolean).join(' ') : '', c?.city || q.city].filter(Boolean).join(', ')
                          return address ? (
                            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="block text-2xs text-ink-mute hover:text-primary-press hover:underline truncate max-w-[160px]" title={t('Ouvrir dans Google Maps')}>
                              {address}
                            </a>
                          ) : null
                        })()}
                        {group && !wide && <CompanyBadge id={q.company} className="mt-0.5" />}
                        {dq.trim().length >= 3 && note && fold(note).includes(fold(dq.trim())) && <p className="text-2xs text-primary-press truncate max-w-[170px]">{t('« {message} »', { message: t(note) })}</p>}
                          </div>
                        </div>
                      </td>
                      {wide && <td className="td px-2.5" onClick={(e) => e.stopPropagation()}>
                        {clientById(q.clientId)?.email ? (
                          <a href={`mailto:${clientById(q.clientId)!.email}`} className="text-xs text-ink-secondary hover:text-primary-press hover:underline truncate block max-w-[200px]" title={clientById(q.clientId)!.email}>
                            {clientById(q.clientId)!.email}
                          </a>
                        ) : (
                          <span className="text-xs text-ink-faint">—</span>
                        )}
                      </td>}
                      {group && wide && (
                        <td className="td px-2.5">
                          <CompanyBadge id={q.company} />
                        </td>
                      )}
                      <td className="td px-2.5">
                        <RepAvatar id={q.repId} />
                      </td>
                      <td className="td px-2.5 text-right font-semibold text-ink tnum whitespace-nowrap">{money(q.amount, false)}</td>
                      {costs && (
                        <td className="td px-2.5 text-right tnum">
                          {Number.isNaN(margin) ? <span className="text-ink-faint">—</span> : <span className={cn('font-semibold', margin >= 32 ? 'text-tone-good-ink' : margin >= 25 ? 'text-tone-warn-ink' : 'text-tone-critical-ink')}>{pct(margin)}</span>}
                        </td>
                      )}
                      <td className="td px-2.5">
                        <StatusPicker q={q} via="liste" pill />
                      </td>
                      <td className="td px-2.5 whitespace-nowrap">
                        {q.views > 0 ? (
                          <span className={cn('inline-flex items-center gap-1 text-xs', q.views >= 3 ? 'text-ink font-semibold' : 'text-ink-mute')}>
                            <Eye className="w-3.5 h-3.5" />
                            {q.views}
                          </span>
                        ) : (
                          <span className="text-xs text-ink-faint">—</span>
                        )}
                      </td>
                      <td className="td px-2.5 pr-3 sticky right-0 z-[1] bg-white shadow-[inset_0_1px_0_var(--color-hairline),-8px_0_8px_-8px_rgba(0,0,0,0.12)]" onClick={(e) => e.stopPropagation()}>
                        <span className={cn('absolute inset-0 pointer-events-none transition-colors', selected.has(q.id) ? 'bg-primary-wash' : 'group-hover:bg-sand/60')} aria-hidden />
                        <div className="relative flex items-center gap-0.5">
                          <button className="p-1.5 rounded-md hover:bg-sand text-ink-mute hover:text-primary-press" aria-label={t('Envoyer un texto')} onClick={() => setCompose({ kind: 'sms', ctx: ctxFor(q) })}>
                            <MessageSquare className="w-4 h-4" />
                          </button>
                          {/* E-mail opens the user's own mail app (free sending, outside the app). */}
                          {clientById(q.clientId)?.email ? (
                            <a href={`mailto:${clientById(q.clientId)!.email}`} className="p-1.5 rounded-md hover:bg-sand text-ink-mute hover:text-primary-press" aria-label={t('Envoyer un courriel')} title={clientById(q.clientId)!.email}>
                              <Mail className="w-4 h-4" />
                            </a>
                          ) : (
                            <span className="p-1.5 text-ink-faint" aria-label={t('Aucun courriel')} title={t('Aucun courriel')}>
                              <Mail className="w-4 h-4" />
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
        {load === 'ready' && <Pagination {...pager} />}
      </div>
      {bulk.dialog}
      <ComposeDrawer kind={compose?.kind ?? null} ctx={compose?.ctx ?? {}} onClose={() => setCompose(null)} />
    </Page>
  )
}

/** Phones and tablets (below xl): one card per quote, like the leads and clients lists, so nothing scrolls sideways. */
function QuoteCards({ quotes, group, costs, onOpen, onText }: { quotes: Q[]; group: boolean; costs: boolean; onOpen: (id: string) => void; onText: (q: Q) => void }) {
  return (
    <div className="@container xl:hidden">
      <ul className="divide-y divide-hairline @2xl:divide-y-0 @2xl:grid @2xl:grid-cols-2 @2xl:-mb-px">
        {quotes.map((q) => {
          const c = clientById(q.clientId)
          const address = [c ? [c.no, c.street].filter(Boolean).join(' ') : '', c?.city || q.city].filter(Boolean).join(', ')
          const margin = marginPct(q)
          return (
            <li key={q.id} onClick={() => onOpen(q.id)} className="px-4 py-3.5 flex gap-3 cursor-pointer hover:bg-sand/60 @2xl:border-b @2xl:border-hairline @2xl:odd:border-r">
              <Avatar name={clientName(q)} size="md" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-baseline gap-2">
                  <p className="min-w-0 flex-1 text-sm font-semibold text-ink truncate" title={clientName(q)}>
                    {clientName(q)}
                  </p>
                  <span className="text-2xs text-ink-mute whitespace-nowrap shrink-0 tnum">{shortDate(q.date)}</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-ink tnum">{q.no}</span>
                  {q.legacy && <OldBadge />}
                  <span className="ml-auto font-semibold text-ink tnum">{money(q.amount, false)}</span>
                  {costs && !Number.isNaN(margin) && <span className={cn('font-semibold tnum', margin >= 32 ? 'text-tone-good-ink' : margin >= 25 ? 'text-tone-warn-ink' : 'text-tone-critical-ink')}>{pct(margin)}</span>}
                </div>
                <div className="flex flex-col items-stretch gap-1 text-xs" onClick={(e) => e.stopPropagation()}>
                  {address ? (
                    <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="self-start inline-flex items-center gap-1.5 text-ink-secondary max-w-full">
                      <MapPin className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                      <span className="truncate">{address}</span>
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-ink-faint">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />—
                    </span>
                  )}
                  {c?.email ? (
                    <a href={`mailto:${c.email}`} className="self-start inline-flex items-center gap-1.5 text-ink-secondary max-w-full">
                      <Mail className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                      <span className="truncate">{c.email}</span>
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-ink-faint">
                      <Mail className="w-3.5 h-3.5 shrink-0" />—
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 pt-0.5" onClick={(e) => e.stopPropagation()}>
                  <span className="shrink-0">
                    <StatusPicker q={q} via="liste" pill />
                  </span>
                  {group && <CompanyBadge id={q.company} />}
                  <span className="ml-auto flex items-center gap-1.5 shrink-0">
                    {q.views > 0 && (
                      <span className={cn('inline-flex items-center gap-1 text-xs mr-1', q.views >= 3 ? 'text-ink font-semibold' : 'text-ink-mute')} title={t('Vues')}>
                        <Eye className="w-3.5 h-3.5" />
                        {q.views}
                      </span>
                    )}
                    <RepAvatar id={q.repId} size="sm" />
                    <button className="w-8 h-8 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary" aria-label={t('Envoyer un texto')} onClick={() => onText(q)}>
                      <MessageSquare className="w-4 h-4" />
                    </button>
                  </span>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
