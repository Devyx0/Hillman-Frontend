import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox, Plus, Search } from 'lucide-react'
import { LeadFilterChips, LeadFilters } from '../components/lead-filters'
import { EMPTY_LEAD_FILTERS, leadMatches, type LeadFilterValues } from '../lib/lead-filter'
import { Pager } from '../components/Pager'
import { pageSlice } from '../lib/paging'
import { LeadStageBadge } from '../components/leads'
import { SkeletonRows } from '../components/states'
import { Avatar, CompanyBadge, Empty, Page, PageHeader, RepAvatar, Tabs } from '../components/ui'
import { useAccess } from '../auth/access'
import { useAuth } from '../auth/AuthContext'
import { inScope, useApp } from '../context/AppContext'
import { ALL_LEADS, LEAD_PROFILES, channelStyle, leadBucket, leadStage, type LeadBucket } from '../data/leads'
import { repById } from '../data/mock'
import { activeSources } from '../data/settings'
import { request, useStore } from '../data/store'
import { t } from '../i18n'
import { openCreate } from '../lib/create'
import { API_MODE } from '../api/config'
import { cn, normalize } from '../lib/utils'

type Filter = 'all' | LeadBucket
type SortKey = 'name' | 'work' | 'source' | 'stage' | 'rep' | 'received'
type Sort = { key: SortKey; dir: 'asc' | 'desc' } | null

/** Leads inbox (mockup: `C3`). */
const PAGE_SIZE = 50

export default function Leads({ viewSwitch }: { viewSwitch?: ReactNode }) {
  const version = useStore()
  const { scope } = useApp()
  const access = useAccess()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<LeadFilterValues>(EMPTY_LEAD_FILTERS)
  // null: the list's own order (newest first). A header click sorts by it, a second click reverses.
  const [sort, setSort] = useState<Sort>(null)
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

  // Sources offered by the filter: the active list from Settings, plus any older source still on a lead.
  // Memoized on the store version: with tens of thousands of leads, recomputing on every keystroke is noticeable.
  const sourceOptions = useMemo(() => [...new Set([...activeSources(), ...ALL_LEADS.map((l) => l.channel)])], [version]) // eslint-disable-line react-hooks/exhaustive-deps
  // Without `leads.viewAll` a rep sees only the leads assigned to them (or that they created).
  const leads = useMemo(() => ALL_LEADS.filter((l) => inScope(scope, l.company) && access.lead(l)), [version, scope, user]) // eslint-disable-line react-hooks/exhaustive-deps
  const inFunnel = (l: (typeof leads)[number]) => leadStage(l) >= 0 && leadStage(l) < 4
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, new: 0, qualified: 0, booked: 0, converted: 0, lost: 0 }
    for (const l of leads) {
      if (inFunnel(l)) c.all++
      const b = leadBucket(l)
      if (b in c) c[b as Filter]++
    }
    return c
  }, [leads]) // eslint-disable-line react-hooks/exhaustive-deps
  const count = (f: Filter) => counts[f]
  const work = (l: (typeof leads)[number]) => (LEAD_PROFILES[l.id] ? t(LEAD_PROFILES[l.id].work) : l.message || '—')
  const rows = useMemo(() => {
    const q = normalize(query)
    const list = leads
      .filter((l) => (filter === 'all' ? inFunnel(l) : leadBucket(l) === filter))
      .filter((l) => leadMatches(l, filters))
      .filter((l) => !q || normalize(`${l.name} ${l.phone} ${l.city} ${l.email ?? ''} ${work(l)}`).includes(q))
    if (!sort) return list
    const value = (l: (typeof leads)[number]): string | number => {
      switch (sort.key) {
        case 'name': return normalize(l.name)
        case 'work': return normalize(work(l))
        case 'source': return normalize(t(l.channel))
        case 'stage': return leadStage(l)
        case 'rep': return normalize(repById(l.repId ?? '')?.first ?? '~')
        case 'received': return l.receivedAt ?? l.received ?? ''
      }
    }
    const dir = sort.dir === 'asc' ? 1 : -1
    return list
      .map((l) => ({ l, v: value(l) }))
      .sort((a, b) => (a.v < b.v ? -dir : a.v > b.v ? dir : 0))
      .map((x) => x.l)
  }, [leads, filter, filters, query, sort]) // eslint-disable-line react-hooks/exhaustive-deps
  // Long lists: one page at a time (the counts above still cover every lead).
  const [pageAt, setPageAt] = useState({ key: '', n: 1 })
  const resetKey = `${filter}|${JSON.stringify(filters)}|${query}|${scope}|${sort?.key ?? ''}:${sort?.dir ?? ''}`
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'received' ? 'desc' : 'asc' }))
  const sortHead = (key: SortKey, label: string, className?: string) => (
    <th className={cn('th', className)} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => sortBy(key)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === key && 'text-ink')}>
        {label}
        {sort?.key === key ? sort.dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" /> : <ArrowUpDown className="w-3 h-3 opacity-40" />}
      </button>
    </th>
  )
  const { page, pageCount, from, items: pageRows } = pageSlice(rows, PAGE_SIZE, pageAt, resetKey)
  const goTo = (n: number) => {
    setPageAt({ key: resetKey, n: Math.max(1, Math.min(pageCount, n)) })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <Page wide>
      <PageHeader
        title={access.seesAll.leads ? t('Leads') : t('Vos leads')}
        subtitle={access.seesAll.leads ? undefined : t('Les leads qui vous sont assignés')}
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
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <Tabs<Filter>
          value={filter}
          onChange={setFilter}
          tabs={[
            { value: 'all', label: t('Tous'), count: count('all') },
            { value: 'new', label: t('Nouveaux'), count: count('new') },
            { value: 'qualified', label: t('Qualifiés'), count: count('qualified') },
            { value: 'booked', label: t('RDV réservés'), count: count('booked') },
            { value: 'converted', label: t('Convertis'), count: count('converted') },
            { value: 'lost', label: t('Non qualifiés'), count: count('lost') },
          ]}
        />
        <LeadFilters value={filters} onChange={setFilters} leads={leads} sources={sourceOptions} showCompany={scope === 'all'} className="md:ml-auto" />
        <label className="relative md:w-72">
          <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9" aria-label={t('Rechercher un lead')} />
        </label>
      </div>
      <LeadFilterChips value={filters} onChange={setFilters} />
      <div className="bg-white rounded-xl shadow-card overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : (
          <>
            <table className="w-full hidden md:table">
              <thead className="border-b border-hairline">
                <tr>
                  {sortHead('name', t('Nom'))}
                  {sortHead('work', t('Demande'))}
                  {sortHead('source', t('Source'))}
                  {sortHead('stage', t('Étape'))}
                  {sortHead('rep', t('Responsable'))}
                  {sortHead('received', t('Reçu'), 'text-right')}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {pageRows.map((l) => {
                  const ch = channelStyle(l.channel)
                  return (
                    <tr key={l.id} onClick={() => navigate(`/leads/${l.id}`)} className="hover:bg-sand/60 cursor-pointer">
                      <td className="td">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={l.name} size="md" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-ink truncate">{l.name}</p>
                            <p className="text-xs text-ink-mute">{l.city}</p>
                          </div>
                        </div>
                      </td>
                      <td className="td">
                        <span className="line-clamp-1">{work(l)}</span>
                        {scope === 'all' && <CompanyBadge id={l.company} className="mt-1" />}
                      </td>
                      <td className="td">
                        <span className="inline-flex items-center gap-2 whitespace-nowrap">
                          <span className={cn('w-6 h-6 rounded-md flex items-center justify-center', ch.tone)}>
                            <ch.icon className="w-3.5 h-3.5" />
                          </span>
                          {t(l.channel)}
                        </span>
                      </td>
                      <td className="td">
                        <LeadStageBadge lead={l} />
                      </td>
                      <td className="td">
                        <span className="inline-flex items-center gap-2">
                          <RepAvatar id={l.repId ?? (API_MODE ? '' : 'jph')} size="sm" />
                          <span className="truncate">{repById(l.repId ?? (API_MODE ? '' : 'jph'))?.first ?? t('Non assigné')}</span>
                        </span>
                      </td>
                      <td className="td text-right text-xs text-ink-mute whitespace-nowrap">{t(l.ago)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <ul className="md:hidden divide-y divide-hairline">
              {pageRows.map((l) => (
                <li key={l.id}>
                  <button onClick={() => navigate(`/leads/${l.id}`)} className="w-full text-left px-4 py-3.5 flex items-center gap-3 hover:bg-sand/60">
                    <Avatar name={l.name} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink truncate">{l.name}</span>
                      <span className="block text-xs text-ink-mute truncate">
                        {work(l)} · {l.city}
                      </span>
                    </span>
                    <LeadStageBadge lead={l} />
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} pageCount={pageCount} from={from} shown={pageRows.length} total={rows.length} onPage={goTo} />
            {rows.length === 0 && (
              <Empty icon={Inbox} title={t('Aucun lead')}>
                {query || JSON.stringify(filters) !== JSON.stringify(EMPTY_LEAD_FILTERS) ? t('Aucun lead ne correspond à ces filtres.') : t('Les nouvelles demandes (site web, appels, références) arrivent ici.')}
              </Empty>
            )}
          </>
        )}
      </div>
    </Page>
  )
}
