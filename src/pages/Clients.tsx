import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, LoaderCircle, Mail, MapPin, Phone, Search, UserPlus, Users, Workflow, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { SkeletonRows } from '../components/states'
import { Avatar, CompanyBadge, Empty, Page, PageHeader } from '../components/ui'
import { useApp } from '../context/AppContext'
import { CLIENT_COMPANIES, TOTAL_CLIENTS, companiesServing, relativeDay } from '../data/clients'
import { CLIENTS, COMPANIES, TODAY, clientLang, fullName, type CompanyId, ALL_COMPANIES } from '../data/mock'
import { request, useStore } from '../data/store'
import { openCreate } from '../lib/create'
import { toast } from '../lib/toast'
import { cn, normalize, num } from '../lib/utils'
import { locale, t } from '../i18n'
import { API_MODE } from '../api/config'
import { REF, searchClients } from '../data/api-sync'

const daysSince = (day: string) => Math.round((new Date(TODAY + 'T12:00').getTime() - new Date(day.slice(0, 10) + 'T12:00').getTime()) / 864e5)
const mapsHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
/** The day the client record was created; demo records only know the year they became a client (« since »). */
const createdOf = (c: { createdAt?: string; since?: string }) => c.createdAt ?? (c.since ? `${c.since}-01-01` : '')
const createdLabel = (c: { createdAt?: string; since?: string }) =>
  c.createdAt ? new Date(c.createdAt.slice(0, 10) + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : (c.since ?? '')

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

  // API mode: the list holds the first clients only; a search also asks the server and adds what it finds.
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    if (!API_MODE || query.trim().length < 2) return
    let live = true
    const timer = window.setTimeout(() => {
      setSearching(true)
      searchClients(query.trim(), { company: scope !== 'all' ? scope : company !== 'Toutes' ? (company as CompanyId) : undefined })
        .catch(() => undefined)
        .finally(() => live && setSearching(false))
    }, 300)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [query, scope, company])

  // Without `clients.viewAll` a rep sees only their clients (one of their quotes or leads, or created by them).
  const visible = useMemo(() => CLIENTS.filter((c) => access.client(c)), [version, all]) // eslint-disable-line react-hooks/exhaustive-deps
  const cities = useMemo(() => [...new Set(visible.map((c) => c.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [visible])
  const filterFields: FilterField[] = [
    { key: 'type', label: 'Type', all: 'Tous les types', options: ['Résidentiel', 'Commercial', 'Entrepreneur'].map((ty) => ({ value: ty, label: t(ty) })) },
    ...(scope === 'all' ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.map((c) => ({ value: c.id as string, label: c.name })) }] : []),
    { key: 'city', label: 'Ville', all: 'Toutes les villes', options: cities.map((c) => ({ value: c, label: c })) },
    { key: 'lang', label: 'Langue de communication', all: 'Toutes les langues', options: [{ value: 'fr', label: t('Français') }, { value: 'en', label: t('Anglais') }] },
    { key: 'email', label: 'Courriel', all: 'Avec ou sans courriel', options: [{ value: 'yes', label: t('Avec courriel') }, { value: 'no', label: t('Sans courriel') }] },
    { key: 'created', label: 'Créé le', all: 'En tout temps', options: [{ value: '30', label: t('30 derniers jours') }, { value: '90', label: t('90 derniers jours') }, { value: '365', label: t('12 derniers mois') }, { value: 'old', label: t('Plus d’un an') }] },
  ]
  const rows = useMemo(() => {
    const q = normalize(query.trim())
    const digits = query.replace(/\D/g, '')
    const list = visible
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
        if (q) {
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
  }, [visible, query, scope, company, type, filters, sort])
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: DESC_FIRST.includes(key) ? 'desc' : 'asc' }))
  const sortHead = (key: SortKey, label: string, className?: string) => (
    <th className={cn('th', className)} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => sortBy(key)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === key && 'text-ink')}>
        {label}
        {sort?.key === key ? sort.dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" /> : <ArrowUpDown className="w-3 h-3 opacity-40" />}
      </button>
    </th>
  )
  // API mode: real pages of 25 (back to the first page when the filters change).
  const pageKey = `${query}|${JSON.stringify(filters)}|${scope}|${sort?.key}|${sort?.dir}`
  const [pageAt, setPageAt] = useState({ key: pageKey, n: 0 })
  const pageCount = Math.max(1, Math.ceil(rows.length / 25))
  const pageN = API_MODE ? Math.min(pageAt.key === pageKey ? pageAt.n : 0, pageCount - 1) : 0
  const pageStart = pageN * 25
  const goPage = (n: number) => setPageAt({ key: pageKey, n: Math.max(0, Math.min(pageCount - 1, n)) })
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.c.id))
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <Page>
      <PageHeader
        title={all ? t('Clients') : t('Vos clients')}
        subtitle={all ? undefined : t('Les clients de vos soumissions et de vos leads')}
        actions={
          <>
            {can('clients.export') && (
              <button onClick={() => toast(t('Export CSV lancé'))} className="btn btn-sm btn-secondary">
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
        <div className="relative w-full sm:w-1/2 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-mute" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Nom, téléphone, adresse, courriel…')} className="form-input pl-9 bg-white" aria-label={t('Rechercher un client')} />
        </div>
        <FilterPopover align="right" fields={filterFields} value={filters} onChange={setFilters} />
      </div>
      <FilterChips fields={filterFields} value={filters} onChange={setFilters} />
      {selected.size > 0 && (
        <div className="sticky top-20 z-20 bg-ink text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-3 shadow-float menu-in">
          <span className="text-sm font-semibold tnum">
            {selected.size > 1 ? t('{n} sélectionnés', { n: selected.size }) : t('{n} sélectionné', { n: selected.size })}
          </span>
          <div className="flex flex-wrap gap-2 ml-auto">
            <button
              onClick={() => {
                toast(t('Relance démarrée'))
                setSelected(new Set())
              }}
              className="btn btn-xs bg-white text-ink hover:bg-sand"
            >
              <Workflow className="w-3.5 h-3.5" />
              {t('Relancer')}
            </button>
            {can('clients.export') && (
              <button onClick={() => toast(t('Export de la sélection'))} className="btn btn-xs bg-white/15 text-white hover:bg-white/25">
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
      <div className="bg-white rounded-xl shadow-card overflow-hidden">
        {loading && <SkeletonRows rows={8} />}
        <div className={cn('overflow-x-auto', loading && 'hidden')}>
          <table className="w-full min-w-[1060px] [&_td]:px-3 [&_th]:px-3">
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
              {rows.slice(pageStart, pageStart + 25).map(({ c, served }) => (
                <tr key={c.id} onClick={() => navigate(`/clients/${c.id}`)} className={cn('cursor-pointer hover:bg-sand/60 transition-colors', selected.has(c.id) && 'bg-primary-wash')}>
                  <td className="td" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="accent-[var(--color-primary)]" aria-label={t('Sélectionner {name}', { name: fullName(c) })} />
                  </td>
                  <td className="td">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={fullName(c)} size="sm" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-ink truncate max-w-[14rem]">{fullName(c)}</span>
                        {c.company && fullName(c) !== c.company && <span className="block text-2xs text-ink-mute truncate max-w-[14rem]">{c.company}</span>}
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
                      <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-primary-press max-w-[14rem]" title={c.email}>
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
                        <a href={mapsHref(address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-ink-secondary hover:text-primary-press max-w-[16rem]" title={t('Ouvrir dans Google Maps')}>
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
        <div className="px-5 py-3 border-t border-hairline flex items-center justify-between text-xs text-ink-mute">
          <span className="tnum">
            {API_MODE
              ? `${num(rows.length ? pageStart + 1 : 0)} – ${num(Math.min(pageStart + 25, rows.length))} / ${num(rows.length)}${REF.truncated.clients && !query.trim() ? '+' : ''}`
              : t('1 – {n} de {total}', { n: Math.min(25, rows.length), total: num(all ? TOTAL_CLIENTS[scope] + Object.values(CLIENT_COMPANIES).filter((cs) => scope === 'all' || cs.includes(scope)).length : rows.length) })}
            {searching && <LoaderCircle className="inline w-3 h-3 ml-2 animate-spin" />}
          </span>
          {API_MODE && pageCount > 1 && (
            <div className="flex items-center gap-1">
              <button className="p-1.5 rounded-md hover:bg-sand disabled:opacity-40" aria-label={t('Page précédente')} disabled={pageN === 0} onClick={() => goPage(pageN - 1)}>
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="tnum px-1">
                {pageN + 1} / {pageCount}
              </span>
              <button className="p-1.5 rounded-md hover:bg-sand disabled:opacity-40" aria-label={t('Page suivante')} disabled={pageN >= pageCount - 1} onClick={() => goPage(pageN + 1)}>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className={cn('flex items-center gap-1', ((!all && rows.length <= 25) || API_MODE) && 'hidden')}>
            <button className="p-1.5 rounded-md hover:bg-sand" aria-label={t('Page précédente')} disabled>
              <ChevronLeft className="w-4 h-4" />
            </button>
            {[1, 2, 3].map((p) => (
              <button key={p} className={cn('w-7 h-7 rounded-md text-xs font-semibold tnum', p === 1 ? 'bg-ink text-white' : 'hover:bg-sand')}>
                {p}
              </button>
            ))}
            <button className="p-1.5 rounded-md hover:bg-sand" aria-label={t('Page suivante')}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </Page>
  )
}
