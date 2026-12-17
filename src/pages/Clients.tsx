import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, LoaderCircle, Mail, MapPin, Phone, Search, UserPlus, Users, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { Pagination, usePagination } from '../components/pagination'
import { SortMenu } from '../components/sort-menu'
import { SkeletonRows } from '../components/states'
import { Avatar, CompanyBadge, Empty, Page, PageHeader, SortIcon } from '../components/ui'
import { useApp } from '../context/AppContext'
import { companiesServing, relativeDay } from '../data/clients'
import { CLIENTS, COMPANIES, TODAY, clientLang, fullName, type CompanyId, ALL_COMPANIES } from '../data/mock'
import { request, useStore } from '../data/store'
import { openCreate } from '../lib/create'
import { toast } from '../lib/toast'
import { cn, normalize, num } from '../lib/utils'
import { locale, t } from '../i18n'
import { API_MODE } from '../api/config'
import { companyUuid } from '../data/api-sync'
import { clientTypeApi } from '../api/mappers'
import { fetchAll, rowsOf, useRemoteList } from '../data/remote-list'
import { ErrorState } from '../components/states'
import { errorMessage } from '../api/http'

const daysSince = (day: string) => Math.round((new Date(TODAY + 'T12:00').getTime() - new Date(day.slice(0, 10) + 'T12:00').getTime()) / 864e5)
const mapsHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
/** The day the client record was created; demo records only know the year they became a client (« since »). */
const createdOf = (c: { createdAt?: string; since?: string }) => c.createdAt ?? (c.since ? `${c.since}-01-01` : '')
const createdLabel = (c: { createdAt?: string; since?: string }) =>
  c.createdAt ? new Date(c.createdAt.slice(0, 10) + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : (c.since ?? '')

/** CSV download of the given clients (the rows already loaded on this device; same format as the quotes export). */
function exportCsv(rows: { c: (typeof CLIENTS)[number]; served: CompanyId[] }[]) {
  const head = [t('Client'), t('Organisation'), t('Type'), t('Téléphone'), t('Cellulaire'), t('Courriel'), t('Adresse'), t('Ville'), t('Code postal'), t('Langue'), t('Compagnies'), t('Soumissions'), t('Créé le'), t('Dernière activité')]
  const cell = (v: string | number | undefined) => {
    const s = String(v ?? '')
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = rows.map(({ c, served }) =>
    [
      fullName(c),
      c.company ?? '',
      t(c.type),
      c.phone,
      c.mobile ?? '',
      c.email,
      [c.no, c.street].filter(Boolean).join(' '),
      c.city,
      c.postal,
      clientLang(c) === 'en' ? t('Anglais') : t('Français'),
      served.map((id) => ALL_COMPANIES.find((x) => x.id === id)?.name ?? id).join(', '),
      c.quotes,
      createdOf(c).slice(0, 10),
      c.lastActivity ?? '',
    ]
      .map(cell)
      .join(','),
  )
  const blob = new Blob(['\ufeff' + [head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `clients-${TODAY}.csv`
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast(t('Export CSV de {n} clients', { n: num(rows.length) }))
}

type SortKey = 'name' | 'phone' | 'email' | 'address' | 'companies' | 'created' | 'activity'
type Sort = { key: SortKey; dir: 'asc' | 'desc' } | null
/** Dates start newest first; text starts A → Z. */
const DESC_FIRST: SortKey[] = ['created', 'activity']

export default function Clients() {
  const version = useStore()
  const navigate = useNavigate()
  const { scope } = useApp()
  const { can } = useAuth()
  const access = useAccess()
  const all = access.seesAll.clients
  // API mode: the lists are already in memory (cached on this device and refreshed in the background).
  const [loading, setLoading] = useState(!API_MODE)
  useEffect(() => {
    if (API_MODE) return
    let live = true
    request(null, { ms: 350 }).then(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [])
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>(null)
  const [filters, setFilters] = useState<FilterValues>({ type: '', company: '', city: '', lang: '', email: '', created: '' })
  const type = filters.type || 'Tous'
  const company = filters.company || 'Toutes'
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    setFilters((f) => ({ ...f, company: '' }))
    setSelected(new Set())
  }, [scope])

  // With the server: the clients for these filters, a page at a time (company, type and search are read by the server;
  // city, language, e-mail and « Créé le » filter the rows read). Demo: every client, filtered here.
  const [dq, setDq] = useState('')
  useEffect(() => {
    const id = window.setTimeout(() => setDq(query.trim()), 300)
    return () => window.clearTimeout(id)
  }, [query])
  const serverQuery = API_MODE
    ? {
        company: companyUuid(scope !== 'all' ? scope : company !== 'Toutes' ? company : undefined),
        type: type !== 'Tous' ? clientTypeApi(type) : undefined,
        search: dq || undefined,
      }
    : null
  const remote = useRemoteList('clients', serverQuery)
  const searching = remote.busy && !remote.loading
  // Without `clients.viewAll` a rep sees only their clients (one of their quotes or leads, or created by them).
  const visible = useMemo(() => (remote.enabled ? remote.rows : CLIENTS).filter((c) => access.client(c)), [version, all, remote.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const cities = useMemo(() => [...new Set(visible.map((c) => c.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [visible])
  const filterFields: FilterField[] = [
    { key: 'type', label: 'Type', all: 'Tous les types', options: ['Résidentiel', 'Commercial', 'Entrepreneur'].map((ty) => ({ value: ty, label: t(ty) })) },
    ...(scope === 'all' ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.map((c) => ({ value: c.id as string, label: c.name })) }] : []),
    { key: 'city', label: 'Ville', all: 'Toutes les villes', options: cities.map((c) => ({ value: c, label: c })) },
    { key: 'lang', label: 'Langue de communication', all: 'Toutes les langues', options: [{ value: 'fr', label: t('Français') }, { value: 'en', label: t('Anglais') }] },
    { key: 'email', label: 'Courriel', all: 'Avec ou sans courriel', options: [{ value: 'yes', label: t('Avec courriel') }, { value: 'no', label: t('Sans courriel') }] },
    { key: 'created', label: 'Créé le', all: 'En tout temps', options: [{ value: '30', label: t('30 derniers jours') }, { value: '90', label: t('90 derniers jours') }, { value: '365', label: t('12 derniers mois') }, { value: 'old', label: t('Plus d’un an') }] },
  ]
  /** The filters and sort of the page applied to `source` (the rows read, or every row for the export). */
  const rowsFor = (source: typeof visible) => {
    const q = normalize(query.trim())
    const digits = query.replace(/\D/g, '')
    const list = source
      .map((c) => ({ c, served: companiesServing(c) }))
      .filter((r) => {
        if ((scope !== 'all' && !r.served.includes(scope)) || (company !== 'Toutes' && !r.served.includes(company as CompanyId)) || (type !== 'Tous' && r.c.type !== type)) return false
        if (filters.city && r.c.city !== filters.city) return false
        if (filters.lang && clientLang(r.c) !== filters.lang) return false
        if (filters.email && (filters.email === 'yes') !== !!r.c.email) return false
        if (filters.created) {
          const created = createdOf(r.c)
          const age = created ? daysSince(created) : Infinity
          if (filters.created === 'old' ? age <= 365 : age > Number(filters.created)) return false
        }
        if (q && !remote.enabled) {
          const hay = normalize(`${fullName(r.c)} ${r.c.company ?? ''} ${r.c.email} ${r.c.no} ${r.c.street} ${r.c.city} ${r.c.postal}`)
          const phones = (r.c.phone + (r.c.mobile ?? '')).replace(/\D/g, '')
          if (!hay.includes(q) && !(digits.length >= 3 && phones.includes(digits))) return false
        }
        return true
      })
    if (!sort) return list
    const text = (r: (typeof list)[number]): string => {
      switch (sort.key) {
        case 'name': return fullName(r.c)
        case 'phone': return (r.c.phone || r.c.mobile || '').replace(/\D/g, '')
        case 'email': return r.c.email ?? ''
        case 'address': return `${r.c.city ?? ''} ${r.c.street ?? ''} ${r.c.no ?? ''}`.trim()
        case 'companies': return r.served.map((id) => ALL_COMPANIES.find((x) => x.id === id)?.name ?? id).join(', ')
        case 'created': return createdOf(r.c)
        case 'activity': return r.c.lastActivity ?? ''
      }
    }
    const dir = sort.dir === 'asc' ? 1 : -1
    // Empty values always go last, whatever the direction.
    return [...list].sort((a, b) => {
      const x = text(a), y = text(b)
      if (!x !== !y) return x ? -1 : 1
      return dir * x.localeCompare(y, locale(), { numeric: true, sensitivity: 'base' })
    })
  }
  const rows = useMemo(() => rowsFor(visible), [visible, query, scope, company, type, filters, sort, remote.enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  // Nothing to show yet: the demo's first load, or the server's first page with no rows already known.
  const waiting = loading || (remote.loading && !rows.length)
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: DESC_FIRST.includes(key) ? 'desc' : 'asc' }))
  const sortHead = (key: SortKey, label: string, className?: string) => (
    <th className={cn('th', className)} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => sortBy(key)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === key && 'text-ink')}>
        {label}
        <SortIcon dir={sort?.key === key ? sort.dir : null} />
      </button>
    </th>
  )
  // Pages of 25 (back to the first page when the filters change).
  const { items: pageRows, pager } = usePagination(rows, `${query}|${JSON.stringify(filters)}|${scope}|${sort?.key}|${sort?.dir}`, { remote: remote.enabled ? { hasMore: remote.hasMore, loadMore: remote.loadMore } : undefined })
  // Export: with the server, every client of the list (read now, 200 a page), through the same filters.
  const [exporting, setExporting] = useState(false)
  const exportAll = async () => {
    if (!remote.enabled || !serverQuery || !remote.hasMore) return exportCsv(rows)
    setExporting(true)
    try {
      const ids = new Set(await fetchAll('clients', serverQuery))
      // Read into the cache: the same filters now see every row.
      const all = rowsOf('clients', [...ids]).filter((c) => access.client(c))
      const keep = new Set(all.map((c) => c.id))
      exportCsv(rowsFor(all).filter((r) => keep.has(r.c.id)))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setExporting(false)
    }
  }
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.c.id))
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <Page className="lg:max-w-none">
      <PageHeader
        title={all ? t('Clients') : t('Vos clients')}
        subtitle={all ? undefined : t('Les clients de vos soumissions et de vos leads')}
        actions={
          <>
            {can('clients.export') && (
              <button onClick={() => void exportAll()} disabled={!rows.length || exporting} className="btn btn-sm btn-secondary">
                <Download className="w-4 h-4" />
                {t('Exporter')}
              </button>
            )}
            <button onClick={() => openCreate('client', { company: scope !== 'all' ? scope : undefined })} className="btn btn-sm btn-primary">
              <UserPlus className="w-4 h-4" />
              {t('Nouveau client')}
            </button>
          </>
        }
      />
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative w-full sm:flex-1 xl:flex-none xl:w-1/2 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-mute" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9 bg-white" aria-label={t('Rechercher un client')} />
        </div>
        {/* Phones: Filtres and Trier side by side under the search (no column headings to tap there). */}
        <div className="flex gap-2 sm:contents">
          <FilterPopover align="right" block className="flex-1 min-w-0 sm:flex-none" fields={filterFields} value={filters} onChange={setFilters} />
          <SortMenu
            className="flex-1 min-w-0 sm:flex-none xl:hidden"
            value={sort}
            onPick={sortBy}
            onClear={() => setSort(null)}
            options={[
              { key: 'name', label: t('Client') },
              { key: 'created', label: t('Créé le') },
              { key: 'activity', label: t('Activité') },
              { key: 'phone', label: t('Téléphone') },
              { key: 'email', label: t('Courriel') },
              { key: 'address', label: t('Adresse') },
              ...(scope === 'all' ? [{ key: 'companies' as const, label: t('Compagnies') }] : []),
            ]}
          />
        </div>
      </div>
      <FilterChips fields={filterFields} value={filters} onChange={setFilters} />
      {selected.size > 0 && (
        <div className="sticky top-20 z-20 bg-ink text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-3 shadow-float menu-in">
          <span className="text-sm font-semibold tnum">
            {selected.size > 1 ? t('{n} sélectionnés', { n: selected.size }) : t('{n} sélectionné', { n: selected.size })}
          </span>
          <div className="flex flex-wrap gap-2 ml-auto">
            {can('clients.export') && (
              <button onClick={() => exportCsv(visible.filter((c) => selected.has(c.id)).map((c) => ({ c, served: companiesServing(c) })))} className="btn btn-xs bg-white/15 text-white hover:bg-white/25">
                <Download className="w-3.5 h-3.5" />
                {t('Exporter')}
              </button>
            )}
            <button onClick={() => setSelected(new Set())} className="p-1.5 rounded-md hover:bg-white/15" aria-label={t('Annuler la sélection')}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
      <div className="@container bg-white rounded-xl shadow-card overflow-hidden">
        {remote.error && <ErrorState title={t('Impossible de charger les clients')} onRetry={remote.retry} />}
        {/* First read (nothing to show yet): the skeleton alone, without the table header or « Aucun client trouvé ». */}
        {waiting && <SkeletonRows rows={8} />}
        {/* Phones and tablets: one card per client — name and date, phone, e-mail, address, then companies and activity. */}
        {/* Two columns once the card is 42rem wide (iPad mini portrait, or 1024–1279 beside the sidebar; not at 768–1023). Lines drawn per card; the last row's bottom line is clipped by the card. */}
        <ul className={cn('xl:hidden divide-y divide-hairline @2xl:divide-y-0 max-xl:@2xl:grid @2xl:grid-cols-2 @2xl:-mb-px', waiting && 'hidden')}>
          {pageRows.map(({ c, served }) => {
            const address = [[c.no, c.street].filter(Boolean).join(' '), c.city].filter(Boolean).join(', ')
            const phone = c.mobile ?? c.phone
            return (
              <li key={c.id} onClick={() => navigate(`/clients/${c.id}`)} className="px-4 py-3.5 flex gap-3 cursor-pointer hover:bg-sand/60 @2xl:border-b @2xl:border-hairline @2xl:odd:border-r">
                <Avatar name={fullName(c)} size="md" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline gap-2">
                    <p className="min-w-0 flex-1 text-sm font-semibold text-ink truncate" title={fullName(c)}>
                      {fullName(c)}
                    </p>
                    {clientLang(c) === 'en' && <span className="badge bg-sand text-ink-mute uppercase shrink-0">{t('EN')}</span>}
                    <span className="text-2xs text-ink-mute whitespace-nowrap shrink-0">{createdLabel(c)}</span>
                  </div>
                  {/* Every line is always there (a dash when empty), so all the cards are the same height. */}
                  <p className="text-2xs text-ink-mute truncate">{c.company && fullName(c) !== c.company ? c.company : '—'}</p>
                  <div className="flex flex-col items-start gap-1 text-xs" onClick={(e) => e.stopPropagation()}>
                    {phone ? (
                      <a href={telHref(phone)} className="inline-flex items-center gap-1.5 text-primary-press tnum">
                        <Phone className="w-3.5 h-3.5 shrink-0" />
                        {phone}
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-ink-faint">
                        <Phone className="w-3.5 h-3.5 shrink-0" />—
                      </span>
                    )}
                    {c.email ? (
                      <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 text-ink-secondary max-w-full">
                        <Mail className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                        <span className="truncate">{c.email}</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-ink-faint">
                        <Mail className="w-3.5 h-3.5 shrink-0" />—
                      </span>
                    )}
                    {address ? (
                      <a href={mapsHref(address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-ink-secondary max-w-full">
                        <MapPin className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                        <span className="truncate">{address}</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-ink-faint">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />—
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-0.5 min-h-5">
                    {scope === 'all' && served.map((id) => <CompanyBadge key={id} id={id} />)}
                    <span className="ml-auto text-2xs text-ink-mute whitespace-nowrap">{relativeDay(c.lastActivity)}</span>
                  </div>
                </div>
              </li>
            )
          })}
          {rows.length === 0 && (
            <li className="@2xl:col-span-2">
              <Empty icon={Users} title={t('Aucun client trouvé.')} />
            </li>
          )}
        </ul>
        <div className={cn('hidden xl:block overflow-x-auto', waiting && 'xl:hidden')}>
          {/* Fixed layout: each column keeps its share of the width whatever the rows hold (« Client » takes the rest). */}
          {/* Fits the content area from xl (1280px) up: short columns get a set width, e-mail and address share the rest. */}
          <table className="w-full min-w-[900px] table-fixed [&_td]:px-3 [&_th]:px-3">
            <colgroup>
              <col style={{ width: '2.5rem' }} />
              <col />
              <col style={{ width: '8.5rem' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: '18%' }} />
              {scope === 'all' && <col style={{ width: '11%' }} />}
              <col style={{ width: '7rem' }} />
              <col style={{ width: '6rem' }} />
            </colgroup>
            <thead className="border-b border-hairline">
              <tr>
                <th className="th w-10">
                  <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.c.id)))} className="accent-[var(--color-primary)]" aria-label={t('Tout sélectionner')} />
                </th>
                {sortHead('name', t('Client'))}
                {sortHead('phone', t('Téléphone'))}
                {sortHead('email', t('Courriel'))}
                {sortHead('address', t('Adresse'))}
                {scope === 'all' && sortHead('companies', t('Compagnies'))}
                {sortHead('created', t('Créé le'))}
                {sortHead('activity', t('Activité'))}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {pageRows.map(({ c, served }) => (
                <tr key={c.id} onClick={() => navigate(`/clients/${c.id}`)} className={cn('cursor-pointer hover:bg-sand/60 transition-colors', selected.has(c.id) && 'bg-primary-wash')}>
                  <td className="td" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="accent-[var(--color-primary)]" aria-label={t('Sélectionner {name}', { name: fullName(c) })} />
                  </td>
                  <td className="td">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={fullName(c)} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-ink truncate" title={fullName(c)}>{fullName(c)}</span>
                        {c.company && fullName(c) !== c.company && <span className="block text-2xs text-ink-mute truncate">{c.company}</span>}
                      </span>
                      {clientLang(c) === 'en' && (
                        <span className="badge bg-sand text-ink-mute uppercase shrink-0" title={t('Communique en anglais')}>
                          {t('EN')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="td whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {c.mobile || c.phone ? (
                      <a href={telHref(c.mobile ?? c.phone)} className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-primary-press tnum">
                        <Phone className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                        {c.mobile ?? c.phone}
                      </a>
                    ) : (
                      <span className="text-ink-faint">—</span>
                    )}
                  </td>
                  <td className="td" onClick={(e) => e.stopPropagation()}>
                    {c.email ? (
                      <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-primary-press max-w-full" title={c.email}>
                        <Mail className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                        <span className="truncate">{c.email}</span>
                      </a>
                    ) : (
                      <span className="text-ink-faint">—</span>
                    )}
                  </td>
                  <td className="td" onClick={(e) => e.stopPropagation()}>
                    {(() => {
                      const address = [[c.no, c.street].filter(Boolean).join(' '), c.city].filter(Boolean).join(', ')
                      return address ? (
                        <a href={mapsHref(address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-primary-press max-w-full" title={address}>
                          <MapPin className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                          <span className="truncate">{address}</span>
                        </a>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )
                    })()}
                  </td>
                  {scope === 'all' && (
                    <td className="td">
                      <div className="flex flex-wrap gap-1">{served.length ? served.map((id) => <CompanyBadge key={id} id={id} />) : <span className="text-ink-faint">—</span>}</div>
                    </td>
                  )}
                  <td className="td text-xs whitespace-nowrap text-ink-secondary tnum">{createdLabel(c) || <span className="text-ink-faint">—</span>}</td>
                  <td className="td text-xs whitespace-nowrap text-ink-mute">{relativeDay(c.lastActivity)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8}>
                    <Empty icon={Users} title={t('Aucun client trouvé.')}>
                      {query.trim() || Object.values(filters).some(Boolean) ? t('Vérifiez l’orthographe ou retirez des filtres.') : t('Créez une fiche avec « Nouveau client ».')}
                    </Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination {...pager} className={cn(waiting && 'hidden')} extra={searching && <LoaderCircle className="w-3 h-3 animate-spin" />} />
      </div>
    </Page>
  )
}
