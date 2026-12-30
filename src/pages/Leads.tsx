import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, BadgeCheck, CalendarCheck, Check, ChevronDown, CircleDot, FileText, Inbox, Mail, MapPin, MessageSquare, Phone, PhoneCall, Plus, Search, Sparkles } from 'lucide-react'
import { LeadFilterChips, LeadFilters } from '../components/lead-filters'
import { EMPTY_LEAD_FILTERS, leadMatches, type LeadFilterValues } from '../lib/lead-filter'
import { Pagination, usePagination } from '../components/pagination'
import { SkeletonRows } from '../components/states'
import { Avatar, CompanyBadge, Empty, Page, PageHeader, RepAvatar, Tabs, SortIcon } from '../components/ui'
import { useAccess } from '../auth/access'
import { useAuth } from '../auth/AuthContext'
import { inScope, useApp } from '../context/AppContext'
import { ALL_LEADS, LEAD_LOST, LEAD_PROFILES, LEAD_STAGES, channelStyle, leadStage } from '../data/leads'
import { leadColumn, type PipelineColumnId } from '../data/pipeline'
import { isCustomStageKey } from '../data/leads'
import { leadBoardColumns, leadStageStyle, stageStyleFor, useCustomStages, useLeadStageColumns } from '../data/lead-stages'
import { roleIn } from '../data/api-sync'
import { COMPANIES, companyById, repById, type CompanyId, type Lead } from '../data/mock'
import { activeSources } from '../data/settings'
import { request, updateLead as updateLocalLead, useStore } from '../data/store'
import { locale, t } from '../i18n'
import { openCreate } from '../lib/create'
import { API_MODE } from '../api/config'
import { errorMessage } from '../api/http'
import { formatPhone } from '../api/mappers'
import { updateLead as updateApiLead } from '../data/actions'
import { ComposeDrawer, signerName, smsContact, type MessageCtx } from '../components/messaging'
import { MenuButton, type MenuItem } from '../components/menu'
import { toast } from '../lib/toast'
import { cn, normalize } from '../lib/utils'
import { useRemoteList } from '../data/remote-list'
import { companyUuid, sourceByName } from '../data/api-sync'
import { usePipelineSummary } from '../data/pipeline-summary'
import { ErrorState } from '../components/states'
import { leadStageKey, styleLabel, tintStyle } from '../data/status-style'
import { SortMenu } from '../components/sort-menu'

/** « Tous » or one lead stage (the same stages as the kanban). */
type Filter = 'all' | PipelineColumnId
type SortKey = 'name' | 'phone' | 'source' | 'stage' | 'rep' | 'received'
type Sort = { key: SortKey; dir: 'asc' | 'desc' } | null

/** Leads inbox (mockup: `C3`). */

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
  const [compose, setCompose] = useState<MessageCtx | null>(null)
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
  // With the server: the page of leads for this tab and these filters (stage, company, owner, source, search are read
  // by the server; « Créé le » and « Ville » filter the rows read). Demo: every lead, filtered here.
  const [dq, setDq] = useState('')
  useEffect(() => {
    const id = window.setTimeout(() => setDq(query.trim()), 300)
    return () => window.clearTimeout(id)
  }, [query])
  const companyFilter = filters.company || (scope !== 'all' ? scope : '')
  // The tabs are the lead stages of the companies shown (with the server: Paramètres → Statuts, stages added included).
  const { columns: stageColumns } = useLeadStageColumns(companyFilter ? [companyFilter as CompanyId] : COMPANIES.filter((c) => !API_MODE || roleIn(c.id)).map((c) => c.id))
  const columns = leadBoardColumns(stageColumns)
  const remote = useRemoteList(
    'leads',
    API_MODE
      ? {
          company: companyUuid(companyFilter || undefined),
          stage: filter === 'all' ? undefined : filter,
          rep: filters.owner && filters.owner !== 'none' ? filters.owner : undefined,
          unassigned: filters.owner === 'none' || undefined,
          source: filters.source ? sourceByName(filters.source)?.id : undefined,
          search: dq || undefined,
          leads_only: true,
        }
      : null,
  )
  const leads = useMemo(
    () => (remote.enabled ? remote.rows : ALL_LEADS).filter((l) => inScope(scope, l.company) && access.lead(l)),
    [version, scope, user, remote.rows], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Tab counts: the server's, per stage (company and owner only); demo: the leads in memory.
  const summary = usePipelineSummary(API_MODE ? { company: companyUuid(companyFilter || undefined), rep: filters.owner && filters.owner !== 'none' ? filters.owner : undefined } : null)
  const counts = useMemo(() => {
    const c: Partial<Record<Filter, number>> = {}
    if (API_MODE) {
      if (summary) {
        for (const col of columns) c[col.id] = summary.leads[col.id] ?? 0
        c.all = columns.reduce((n, col) => n + (c[col.id] ?? 0), 0)
      }
      return c
    }
    c.all = leads.length
    for (const l of leads) {
      const st = leadColumn(l)
      c[st] = (c[st] ?? 0) + 1
    }
    return c
  }, [leads, summary, columns])
  const count = (f: Filter) => counts[f]
  const work = (l: (typeof leads)[number]) => (LEAD_PROFILES[l.id] ? t(LEAD_PROFILES[l.id].work) : l.message || '—')
  const rows = useMemo(() => {
    const q = normalize(query)
    const list = leads
      .filter((l) => filter === 'all' || leadColumn(l) === filter)
      .filter((l) => leadMatches(l, filters))
      // The server already searched (name, phone, e-mail…); demo: searched here.
      .filter((l) => remote.enabled || !q || normalize(`${l.name} ${l.phone} ${l.city} ${l.email ?? ''} ${work(l)}`).includes(q))
    if (!sort) return list
    const value = (l: (typeof leads)[number]): string | number => {
      switch (sort.key) {
        case 'name': return normalize(l.name)
        case 'phone': return (l.phone ?? '').replace(/\D/g, '') || '~'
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
  }, [leads, filter, filters, query, sort, remote.enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  // Long lists: one page at a time (the counts above still cover every lead).
  const resetKey = `${filter}|${JSON.stringify(filters)}|${query}|${scope}|${sort?.key ?? ''}:${sort?.dir ?? ''}`
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'received' ? 'desc' : 'asc' }))
  const sortHead = (key: SortKey, label: string, className?: string) => (
    <th className={cn('th', className)} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => sortBy(key)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === key && 'text-ink')}>
        {label}
        <SortIcon dir={sort?.key === key ? sort.dir : null} />
      </button>
    </th>
  )
  const { items: pageRows, pager } = usePagination(rows, resetKey, { scrollTop: true, remote: remote.enabled ? { hasMore: remote.hasMore, loadMore: remote.loadMore, total: !dq && !filters.received && !filters.city && !filters.source && !filters.company ? count(filter) : undefined } : undefined })

  return (
    <Page className="lg:max-w-none">
      <PageHeader
        title={access.seesAll.leads ? t('Leads') : t('Vos leads')}
        subtitle={access.seesAll.leads ? undefined : t('Les leads qui vous sont assignés ou que vous avez créés')}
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
      {/* Phones: tabs, search, then Filtres + Trier. Tablets and small laptops (sm–xl): tabs, then search with both buttons on one row. xl+: one row. */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap md:items-center gap-3">
        <Tabs<Filter>
          className="sm:basis-full xl:basis-auto"
          value={filter}
          onChange={setFilter}
          tabs={[
            { value: 'all', label: t('Tous'), count: count('all') },
            ...columns.map((c) => ({ value: c.id, label: c.label ?? styleLabel('lead', c.key), count: count(c.id) })),
          ]}
        />
        {/* Phones: search first, then Filtres and Trier side by side. From md: filters then search, sorting in the headings. */}
        <div className="order-2 xl:order-none xl:ml-auto flex gap-2">
          <LeadFilters value={filters} onChange={setFilters} leads={leads} sources={sourceOptions} showCompany={scope === 'all'} className="flex-1 min-w-0 sm:flex-none" />
          <SortMenu
            className="flex-1 min-w-0 sm:flex-none xl:hidden"
            value={sort}
            onPick={sortBy}
            onClear={() => setSort(null)}
            options={[
              { key: 'received', label: t('Créé le') },
              { key: 'name', label: t('Nom') },
              { key: 'stage', label: t('Étape') },
              { key: 'source', label: t('Source') },
              { key: 'rep', label: t('Responsable') },
              { key: 'phone', label: t('Téléphone') },
            ]}
          />
        </div>
        <label className="relative order-1 sm:flex-1 xl:flex-none xl:w-72 xl:order-none">
          <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9" aria-label={t('Rechercher un lead')} />
        </label>
      </div>
      <LeadFilterChips value={filters} onChange={setFilters} />
      <div className="@container bg-white rounded-xl shadow-card overflow-hidden">
        {remote.error ? (
          <ErrorState title={t('Impossible de charger les leads')} onRetry={remote.retry} />
        ) : loading || (remote.loading && !rows.length) ? (
          <SkeletonRows rows={6} />
        ) : (
          <>
            <div className="hidden xl:block overflow-x-auto">
              {/* Fixed layout: each column keeps its share of the width whatever the rows hold (« Demande » takes the rest). */}
              <table className="w-full min-w-[1180px] table-fixed">
                <colgroup>
                  <col style={{ width: '16%' }} />
                  <col />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: '10%' }} />
                  {/* QA #21: wide enough for the longest stage (« Rendez-vous réservé », « Appointment booked »). */}
                  <col style={{ width: '13rem' }} />
                  <col style={{ width: '11%' }} />
                  <col style={{ width: '8%' }} />
                  <col style={{ width: '6.5rem' }} />
                </colgroup>
                <thead className="border-b border-hairline">
                  <tr>
                    {sortHead('name', t('Nom'))}
                    <th className="th">{t('Demande')}</th>
                    {sortHead('phone', t('Téléphone'))}
                    {sortHead('source', t('Source'))}
                    {sortHead('stage', t('Étape'))}
                    {sortHead('rep', t('Responsable'))}
                    {sortHead('received', t('Créé le'))}
                    <th className="th w-0">
                      <span className="sr-only">{t('Actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {pageRows.map((l) => {
                    const ch = channelStyle(l.channel)
                    const repId = l.repId ?? (API_MODE ? '' : 'jph')
                    const rep = repById(repId)
                    return (
                      <tr key={l.id} onClick={() => navigate(`/leads/${l.id}`)} className="hover:bg-sand/60 cursor-pointer">
                        <td className="td">
                          <div className="flex items-center gap-3 min-w-0">
                            <Avatar name={l.name} size="md" />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-ink truncate" title={l.name}>
                                {l.name}
                              </p>
                              <p className="text-xs text-ink-mute truncate">{l.city || '—'}</p>
                            </div>
                          </div>
                        </td>
                        <td className="td">
                          <span className="block truncate text-ink-secondary" title={work(l)}>
                            {work(l)}
                          </span>
                          {scope === 'all' && <CompanyBadge id={l.company} className="mt-1" />}
                        </td>
                        <td className="td whitespace-nowrap">
                          {l.phone ? (
                            <a href={telHref(l.phone)} onClick={(e) => e.stopPropagation()} className="text-primary-press hover:underline tnum">
                              {formatPhone(l.phone)}
                            </a>
                          ) : (
                            <span className="text-ink-faint">—</span>
                          )}
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className="flex items-center gap-2 text-ink-secondary min-w-0" title={t(l.channel)}>
                            <ch.icon className="w-4 h-4 text-ink-mute shrink-0" />
                            <span className="truncate">{t(l.channel)}</span>
                          </span>
                        </td>
                        <td className="td" onClick={(e) => e.stopPropagation()}>
                          <StagePicker lead={l} onOpen={() => navigate(`/leads/${l.id}`)} />
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className="flex items-center gap-2 min-w-0">
                            {rep ? <RepAvatar id={repId} size="sm" /> : <span className="w-6 h-6 rounded-full bg-sand text-ink-faint flex items-center justify-center text-xs">—</span>}
                            <span className={cn('truncate', !rep && 'text-ink-mute')}>{rep?.first ?? t('Non assigné')}</span>
                          </span>
                        </td>
                        <td className="td text-xs text-ink-mute whitespace-nowrap" title={l.receivedAt ? new Date(l.receivedAt).toLocaleString(locale()) : undefined}>
                          {createdLabel(l)}
                        </td>
                        <td className="td pr-4" onClick={(e) => e.stopPropagation()}>
                          {/* Right-aligned, so the text button stays in its place on a row without a phone. */}
                          <div className="flex items-center justify-end gap-1.5">
                            {l.phone && (
                              <a href={telHref(l.phone)} className="w-8 h-8 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary" aria-label={t('Appeler {name}', { name: l.name })} title={formatPhone(l.phone)}>
                                <Phone className="w-4 h-4" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => setCompose({ name: l.name, first: l.name.split(' ')[0], company: companyById(l.company).name, rep: signerName(repId), companyId: l.company, contact: smsContact({ leadId: l.id }) })}
                              className="w-8 h-8 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary"
                              aria-label={t('Texto à {name}', { name: l.name })}
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {/* Phones and tablets: one card per lead — name and date, the request, then stage, source, owner and the call/text buttons. */}
            {/* Two columns once the card is 42rem wide (iPad mini portrait, or 1024–1279 beside the sidebar; not at 768–1023). Lines drawn per card; the last row's bottom line is clipped by the card. */}
            <ul className="xl:hidden divide-y divide-hairline @2xl:divide-y-0 max-xl:@2xl:grid @2xl:grid-cols-2 @2xl:-mb-px">
              {pageRows.map((l) => {
                const ch = channelStyle(l.channel)
                const repId = l.repId ?? (API_MODE ? '' : 'jph')
                const rep = repById(repId)
                const open = () => navigate(`/leads/${l.id}`)
                return (
                  <li key={l.id} onClick={open} className="px-4 py-3.5 flex gap-3 cursor-pointer hover:bg-sand/60 @2xl:border-b @2xl:border-hairline @2xl:odd:border-r">
                    <Avatar name={l.name} size="md" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-baseline gap-2">
                        <p className="min-w-0 flex-1 text-sm font-semibold text-ink truncate" title={l.name}>
                          {l.name}
                        </p>
                        <span className="text-2xs text-ink-mute whitespace-nowrap shrink-0">{createdLabel(l)}</span>
                      </div>
                      {/* Location (source at the right), phone, e-mail — always there, a dash when empty, like the client cards. */}
                      <div className="flex flex-col items-stretch gap-1 text-xs" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-2">
                          <span className={cn('min-w-0 flex-1 inline-flex items-center gap-1.5', l.city ? 'text-ink-secondary' : 'text-ink-faint')}>
                            <MapPin className={cn('w-3.5 h-3.5 shrink-0', l.city && 'text-ink-mute')} />
                            <span className="truncate">{l.city || '—'}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-2xs text-ink-mute shrink-0 max-w-[45%]" title={t(l.channel)}>
                            <ch.icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{t(l.channel)}</span>
                          </span>
                        </div>
                        {l.phone ? (
                          <a href={telHref(l.phone)} className="self-start inline-flex items-center gap-1.5 text-primary-press tnum">
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            {formatPhone(l.phone)}
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-ink-faint">
                            <Phone className="w-3.5 h-3.5 shrink-0" />—
                          </span>
                        )}
                        {l.email ? (
                          <a href={`mailto:${l.email}`} className="self-start inline-flex items-center gap-1.5 text-ink-secondary max-w-full">
                            <Mail className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                            <span className="truncate">{l.email}</span>
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-ink-faint">
                            <Mail className="w-3.5 h-3.5 shrink-0" />—
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 pt-0.5">
                        <span onClick={(e) => e.stopPropagation()} className="shrink-0">
                          <StagePicker lead={l} onOpen={open} />
                        </span>
                        <span className="ml-auto flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {rep && <RepAvatar id={repId} size="sm" />}
                          {l.phone && (
                            <a href={telHref(l.phone)} className="w-8 h-8 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary" aria-label={t('Appeler {name}', { name: l.name })}>
                              <Phone className="w-4 h-4" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setCompose({ name: l.name, first: l.name.split(' ')[0], company: companyById(l.company).name, rep: signerName(repId), companyId: l.company, contact: smsContact({ leadId: l.id }) })}
                            className="w-8 h-8 rounded-md border border-hairline flex items-center justify-center text-ink-mute hover:text-primary-press hover:border-primary"
                            aria-label={t('Texto à {name}', { name: l.name })}
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        </span>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
            <Pagination {...pager} />
            {rows.length === 0 && (
              <Empty icon={Inbox} title={t('Aucun lead')}>
                {query || JSON.stringify(filters) !== JSON.stringify(EMPTY_LEAD_FILTERS) ? t('Aucun lead ne correspond à ces filtres.') : t('Les nouvelles demandes (site web, appels, références) arrivent ici.')}
              </Empty>
            )}
          </>
        )}
      </div>
      <ComposeDrawer kind={compose ? 'sms' : null} ctx={compose ?? {}} onClose={() => setCompose(null)} />
    </Page>
  )
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/** « Créé le »: the time today, the weekday and time this week, the date before. */
function createdLabel(l: Lead): string {
  if (!l.receivedAt) return t(l.ago)
  const d = new Date(l.receivedAt)
  if (Number.isNaN(d.getTime())) return t(l.ago)
  const now = new Date()
  const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return time
  if (now.getTime() - d.getTime() < 6 * 864e5) return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${time}`
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

const STAGE_ICONS = [Sparkles, PhoneCall, BadgeCheck, CalendarCheck, FileText]
/** Pill per leadStage() index: the four set by hand, then the quote stages (created, sent, follow-up, signed, refused). */
const STAGE_PILL = [
  'bg-tone-warn-soft text-tone-warn-ink',
  'bg-primary-wash text-primary-press',
  'bg-primary-wash text-primary-press',
  'bg-tone-good-soft text-tone-good-ink',
  'bg-stone text-ink',
  'bg-data-1 text-data-1-ink',
  'bg-tone-warn-soft text-tone-warn-ink',
  'bg-tone-good-soft text-tone-good-ink',
  'bg-tone-critical-soft text-tone-critical-ink',
]

/**
 * The lead's stage as a pill that opens a menu. Nouveau / Contacté / Qualifié / Non qualifié change here; booking an
 * estimate and creating the quote have their own flow on the lead, so those open it.
 */
function StagePicker({ lead, onOpen }: { lead: Lead; onOpen: () => void }) {
  const stage = leadStage(lead)
  // From « Soumission créée » on, the stage follows the lead's quotes: shown, not picked.
  const converted = stage >= 4
  // With the server: the company's name and colour (Paramètres → Statuts); a stage it added has its own.
  const { name, color: custom } = leadStageStyle(lead)
  const onCustom = isCustomStageKey(lead.stageKey)
  const added = useCustomStages(API_MODE ? lead.company : undefined)
  const pill = custom ? '' : stage < 0 ? 'bg-sand text-ink-secondary' : STAGE_PILL[stage]
  const pillStyle = custom ? tintStyle(custom) : undefined
  const builtIn = (frKey: string) => stageStyleFor(lead.company, frKey).name
  const set = async (status: string, stageKey?: string) => {
    if (stageKey ? stageKey === lead.stageKey : status === lead.status && !onCustom) return
    const message = t('Étape : {stage}', { stage: stageKey ? status : builtIn(status) })
    if (!API_MODE) {
      updateLocalLead(lead.id, { status })
      return toast(message)
    }
    try {
      await updateApiLead(lead.id, stageKey ? { stageKey } : { status })
      toast(message)
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  // The stages the company added, set by hand: after « Qualifié », before booking.
  const addedItems: MenuItem[] = added.map((s) => ({
    label: s.label,
    icon: CircleDot,
    active: lead.stageKey === s.key,
    end: lead.stageKey === s.key ? <Check className="w-4 h-4 text-primary-press" /> : undefined,
    onSelect: () => void set(s.label, s.key),
  }))
  const items: MenuItem[] = [
    ...LEAD_STAGES.flatMap((s, i): MenuItem[] => [
      ...(i === 3 ? addedItems : []),
      {
        label: i < 4 ? builtIn(leadStageKey(i)) : t(s),
        icon: STAGE_ICONS[i],
        hint: i === 3 && stage !== 3 ? t('Ouvre la réservation') : i === 4 && !converted ? t('Crée la soumission') : undefined,
        active: i === stage && !onCustom,
        end: i === stage && !onCustom ? <Check className="w-4 h-4 text-primary-press" /> : undefined,
        onSelect: () => (i >= 3 ? onOpen() : void set(['Nouveau', 'Contacté', 'Qualifié'][i])),
      },
    ]),
    { label: builtIn(LEAD_LOST), icon: Ban, divider: true, active: stage < 0, end: stage < 0 ? <Check className="w-4 h-4 text-primary-press" /> : undefined, onSelect: () => void set(LEAD_LOST) },
  ]
  if (converted)
    return (
      <span className={cn('inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap', pill)} style={pillStyle} title={t('Suit les soumissions du lead')}>{name}</span>
    )
  return (
    <MenuButton
      label={t('Étape du lead')}
      align="left"
      width="w-64"
      items={items}
      trigger={
        <>
          <span className="truncate" title={name}>{name}</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
        </>
      }
      triggerClassName={cn('inline-flex items-center gap-1 max-w-full px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap hover:brightness-95', pill)}
      triggerStyle={pillStyle}
    />
  )
}
