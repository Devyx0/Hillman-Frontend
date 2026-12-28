import { Suspense, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { BookOpen, CloudOff, LoaderCircle, RefreshCw, CalendarDays, CalendarPlus, Check, ChevronDown, ChevronsUpDown, Eye, FilePenLine, FileText, Inbox, Layers, LogOut, Menu, MessagesSquare, Plus, Search, Settings, Sun, Undo2, UserPlus, UserRound, Users, X } from 'lucide-react'
import { Avatar, CompanyLogo, StatusBadge, Wordmark, type Icon } from '../components/ui'
import { inScope, useApp, type Scope } from '../context/AppContext'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { ACCOUNTS, ROLE_LABELS, type Account, type Permission } from '../auth/permissions'
import { setViewAsOrigin, viewAsOrigin } from '../auth/session'
import { useStore } from '../data/store'
import { leadStage } from '../data/leads'
import { REF, companyUuid, retrySync, roleIn } from '../data/api-sync'
import { useQuoteStatusSync } from '../data/quote-statuses'
import { useUnreadConversations } from '../data/conversations-api'
import { usePipelineSummary } from '../data/pipeline-summary'
import { useRemoteList } from '../data/remote-list'
import { API_MODE } from '../api/config'
import { CalendarReturn } from '../pages/catalogue/ApiCalendarConnectTab'
import { CLIENTS, COMPANIES, LEADS, QUOTES, THREADS, clientById, fullName, repById, type CompanyId, ALL_COMPANIES } from '../data/mock'
import { t } from '../i18n'
import { LanguageSwitch } from '../i18n/LanguageProvider'
import { useRestoreStaffLanguage } from '../pages/portal/shell'
import { onToast, toast } from '../lib/toast'
import { openCreate } from '../lib/create'
import CreateHost from '../components/create/CreateHost'
import { ConfirmHost, Loading } from '../components/states'
import { cn, money, normalize } from '../lib/utils'

interface NavEntry {
  name: string
  href: string
  icon: Icon
  count?: number
  /** Shown when the user has at least one of these permissions. */
  perm?: Permission[]
  /** Sub-items, listed under the item only while its section is open. */
  children?: NavEntry[]
}

const NAV_GROUPS: { label: string; items: NavEntry[] }[] = [
  {
    label: 'Ventes',
    items: [
      { name: "Aujourd'hui", href: '/', icon: Sun },
      { name: 'Leads', href: '/leads', icon: Inbox },
      { name: 'Soumissions', href: '/soumissions', icon: FilePenLine },
      { name: 'Clients', href: '/clients', icon: Users },
      { name: 'Conversations', href: '/conversations', icon: MessagesSquare },
    ],
  },
  { label: 'Opérations', items: [{ name: 'Agenda', href: '/agenda', icon: CalendarDays }] },
]

const ADMIN_NAV: NavEntry[] = [
  { name: 'Catalogue', href: '/catalogue', icon: BookOpen, perm: ['catalogue.view', 'catalogue.edit'] },
  { name: 'Paramètres', href: '/catalogue?tab=parametres', icon: Settings, perm: ['settings.manage', 'users.manage', 'audit.view'] },
]

function NavItem({ item, sub }: { item: NavEntry; sub?: boolean }) {
  const location = useLocation()
  const { scope } = useApp()
  const access = useAccess()
  const visible = (company: string) => scope === 'all' || scope === company
  // API mode: unread messages from GET /conversations?unread=true (re-read on each route change and every 60 s).
  const apiUnread = useUnreadConversations(scope === 'all' ? undefined : companyUuid(scope), location.pathname, API_MODE && item.href === '/conversations')
  // Badges count only what the user may open (their own leads / threads without the "all" permissions). With the server,
  // the leads still to work (new, contacted, qualified) come from GET /pipeline/summary (it counts what the user sees).
  const leadSummary = usePipelineSummary(API_MODE && item.href === '/leads' ? { company: scope === 'all' ? undefined : companyUuid(scope) } : null)
  const count =
    item.href === '/leads'
      ? API_MODE
        ? leadSummary
          ? leadSummary.leads.new + leadSummary.leads.contacted + leadSummary.leads.qualified
          : undefined
        : LEADS.filter((l) => visible(l.company) && access.lead(l) && leadStage(l) >= 0 && leadStage(l) < 3).length
      : item.href === '/conversations'
        ? API_MODE
          ? apiUnread
          : THREADS.filter((t) => visible(t.company) && access.thread(t)).reduce((n, t) => n + t.unread, 0)
        : item.count
  const onSettings = location.pathname === '/catalogue' && location.search.includes('tab=parametres')
  const resolve = (isActive: boolean) => (item.href.includes('?') ? onSettings : item.href === '/catalogue' ? isActive && !onSettings : isActive)
  return (
    <NavLink
      to={item.href}
      // A parent with sub-items is active only on its own page (its sub-page highlights the sub-item).
      end={item.href === '/' || !!item.children}
      className={({ isActive }) => cn('group flex items-center gap-2.5 px-3 rounded-md text-sm font-medium transition-colors', sub ? 'py-1.5' : 'py-2', resolve(isActive) ? 'bg-primary text-white' : 'text-ink-mute hover:text-ink hover:bg-sand')}
    >
      {({ isActive }) => {
        const active = resolve(isActive)
        return (
          <>
            <item.icon className={cn('w-4 h-4 shrink-0', active ? 'text-white' : 'text-ink-mute group-hover:text-ink')} />
            <span className="flex-1 truncate">{t(item.name)}</span>
            {count ? <span className={cn('tnum text-2xs font-bold min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center', active ? 'bg-white text-primary-press' : 'bg-primary text-white')}>{count}</span> : null}
          </>
        )
      }}
    </NavLink>
  )
}

function CompanySwitcher({ onPick }: { onPick?: () => void }) {
  const { scope, setScope } = useApp()
  const { companies, can } = useAuth()
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Closes on any press outside it (the rest of the page, or the backdrop that closes the phone's menu) and on Esc.
  // A page-wide listener rather than a full-screen layer: inside the sliding sidebar such a layer only covers the sidebar.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const navigate = useNavigate()
  const current = scope === 'all' ? null : ALL_COMPANIES.find((c) => c.id === scope)
  const options = COMPANIES.filter((c) => companies.includes(c.id))
  const group = can('groupView') && options.length > 1
  const manage = can('settings.manage')
  // One company and no group view: the scope is locked, show the logo only.
  if (options.length <= 1 && !group) {
    return (
      <div className="w-full h-12 pl-3 pr-2 flex items-center" aria-label={current?.name}>
        {current ? <CompanyLogo id={current.id} className="h-8 max-w-[150px]" /> : <Wordmark sub={false} />}
      </div>
    )
  }
  const choose = (s: Scope) => {
    setScope(s)
    setOpen(false)
    onPick?.()
    // A company switch always lands on that company's Today page.
    navigate('/')
    toast(s === 'all' ? t('Vue Groupe Hillman — toutes les compagnies') : t('Compte : {name}', { name: ALL_COMPANIES.find((c) => c.id === s)!.name }))
  }
  const openQuotes = (id: CompanyId) => QUOTES.filter((q) => q.company === id && access.quote(q) && ['En soumission', 'À rappeler', 'Rappel courriel envoyé'].includes(q.status)).length
  return (
    <div ref={box} className="relative w-full">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('Changer de compagnie')}
        className={cn('w-full h-12 pl-3 pr-2 rounded-lg border flex items-center gap-2 text-left transition-colors', open ? 'border-primary ring-2 ring-ring bg-white' : 'border-hairline hover:border-hairline-strong hover:bg-sand')}
      >
        <span className="flex-1 min-w-0 flex items-center h-full">{current ? <CompanyLogo id={current.id} className="h-8 max-w-[150px]" /> : <Wordmark sub={false} />}</span>
        <ChevronsUpDown className="w-4 h-4 text-ink-mute shrink-0" />
      </button>
      {open && (
        <>
          <div className="absolute left-0 top-full mt-2 z-50 w-[19rem] bg-white rounded-xl border border-hairline shadow-float overflow-hidden menu-in" role="listbox">
            <p className="label-caps px-4 pt-3 pb-2">{t('Compagnies')}</p>
            <div className="px-2 pb-2 space-y-1">
              {options.map((c) => (
                <button key={c.id} role="option" aria-selected={scope === c.id} onClick={() => choose(c.id)} className={cn('w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors', scope === c.id ? 'bg-primary-wash ring-1 ring-primary/30' : 'hover:bg-sand')}>
                  <span className="w-24 h-10 rounded-md bg-white border border-hairline flex items-center justify-center px-1.5 shrink-0">
                    <CompanyLogo id={c.id} className="max-h-7 w-full object-center" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink truncate">{c.name}</span>
                    <span className="block text-2xs text-ink-mute tnum">
                      {API_MODE ? <OpenQuoteCount id={c.id} /> : t('{n} soumissions ouvertes', { n: openQuotes(c.id) })} · {c.phone}
                    </span>
                  </span>
                  {scope === c.id && <Check className="w-4 h-4 text-primary-press shrink-0" />}
                </button>
              ))}
            </div>
            {group && <div className="border-t border-hairline p-2">
              {group && <button role="option" aria-selected={scope === 'all'} onClick={() => choose('all')} className={cn('w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors', scope === 'all' ? 'bg-primary-wash ring-1 ring-primary/30' : 'hover:bg-sand')}>
                <span className="w-24 h-10 rounded-md bg-sand flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4 text-ink-mute" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">Groupe Hillman</span>
                  <span className="block text-2xs text-ink-mute">{manage ? t("Vue d'ensemble des compagnies · admin") : t("Vue d'ensemble des compagnies")}</span>
                </span>
                {scope === 'all' && <Check className="w-4 h-4 text-primary-press shrink-0" />}
              </button>}
            </div>}
          </div>
        </>
      )}
    </div>
  )
}

function NewMenu() {
  const [open, setOpen] = useState(false)
  const items: { label: string; icon: Icon; go: () => void }[] = [
    { label: t('Soumission'), icon: FileText, go: () => openCreate('quote') },
    { label: t('Client'), icon: UserPlus, go: () => openCreate('client') },
    { label: t('Lead'), icon: Inbox, go: () => openCreate('lead') },
    { label: t('Rendez-vous'), icon: CalendarPlus, go: () => openCreate('appointment') },
  ]
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="btn btn-sm btn-primary">
        <Plus className="w-4 h-4" />
        <span>{t('Nouveau')}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-80" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1.5 z-50 w-52 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in">
            {items.map((it) => (
              <button
                key={it.label}
                onClick={() => {
                  setOpen(false)
                  it.go()
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-ink-secondary hover:bg-sand"
              >
                <it.icon className="w-4 h-4 text-ink-mute" />
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** With the server: a company's open quotes (in quote, to call back, reminder sent), from GET /pipeline/summary. */
function OpenQuoteCount({ id }: { id: CompanyId }) {
  const sum = usePipelineSummary({ company: companyUuid(id) })
  const n = sum ? (['in_quote', 'to_call_back', 'reminder_email_sent'] as const).reduce((m, st) => m + (sum.quotes[st]?.count ?? 0), 0) : '…'
  return <>{t('{n} soumissions ouvertes', { n })}</>
}

function CommandPalette() {
  const { paletteOpen, setPaletteOpen, scope } = useApp()
  const access = useAccess()
  useStore()
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  useEffect(() => {
    if (!paletteOpen) setQuery('')
  }, [paletteOpen])
  // With the server: from 2 characters, the server searches quotes, clients and leads (5 of each); before that, the ones
  // already read on this device. Demo: the data in memory.
  const [dq, setDq] = useState('')
  useEffect(() => {
    const id = window.setTimeout(() => setDq(query.trim()), 250)
    return () => window.clearTimeout(id)
  }, [query])
  const company = scope === 'all' ? undefined : companyUuid(scope)
  const ask = API_MODE && paletteOpen && dq.length >= 2
  const remoteQuotes = useRemoteList('quotes', ask ? { search: dq, company } : null, { limit: 5 })
  const remoteClients = useRemoteList('clients', ask ? { search: dq, company } : null, { limit: 5 })
  const remoteLeads = useRemoteList('leads', ask ? { search: dq, company } : null, { limit: 5 })
  const results = (() => {
    const q = normalize(query.trim())
    // Scope first; without the "all" permissions a rep only finds their own quotes and clients.
    const allowed = (remoteQuotes.enabled ? remoteQuotes.rows : QUOTES).filter((x) => inScope(scope, x.company) && access.quote(x))
    const quotes = allowed.filter((x) => remoteQuotes.enabled || !q || normalize(`${x.no} ${fullName(clientById(x.clientId)!)} ${x.city} ${x.workType}`).includes(q)).slice(0, 5)
    const inScopeClient = (c: (typeof CLIENTS)[number]) => scope === 'all' || (API_MODE ? c.companyId === scope : c.company === scope || QUOTES.some((x) => x.clientId === c.id && x.company === scope))
    const clients = (remoteClients.enabled ? remoteClients.rows : CLIENTS)
      .filter((c) => inScopeClient(c) && access.client(c) && (remoteClients.enabled || !q || normalize(`${fullName(c)} ${c.phone} ${c.mobile ?? ''} ${c.street} ${c.city} ${c.email}`).includes(q)))
      .slice(0, 5)
    // Leads: only once something is typed (the list would otherwise just repeat the newest ones).
    const leads = q
      ? (remoteLeads.enabled ? remoteLeads.rows : LEADS)
          .filter((l) => inScope(scope, l.company) && access.lead(l) && (remoteLeads.enabled || normalize(`${l.name} ${l.phone} ${l.email ?? ''} ${l.city}`).includes(q)))
          .slice(0, 5)
      : []
    return { quotes, clients, leads }
  })()
  const searching = remoteQuotes.busy || remoteClients.busy || remoteLeads.busy || (API_MODE && query.trim().length >= 2 && query.trim() !== dq)
  if (!paletteOpen) return null
  const noResults = !searching && query.trim().length > 0 && !results.quotes.length && !results.clients.length && !results.leads.length
  const go = (to: string) => {
    setPaletteOpen(false)
    navigate(to)
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4">
      <div className="absolute inset-0 bg-black/30" onClick={() => setPaletteOpen(false)} />
      <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-float overflow-hidden menu-in">
        <div className="flex items-center gap-3 px-4 h-14 border-b border-hairline">
          <Search className="w-4 h-4 text-ink-mute" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Nom, téléphone, adresse, no de soumission…')} className="flex-1 text-md outline-none placeholder:text-ink-faint" aria-label={t('Recherche globale')} />
          {searching && <LoaderCircle className="w-4 h-4 text-ink-mute animate-spin" />}
          <kbd className="text-2xs text-ink-mute bg-sand px-1.5 py-0.5 rounded">{t('Échap')}</kbd>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {/* QA #61: a search that finds nothing says so, instead of two bare headings. */}
          {noResults && (
            <div className="px-3 py-8 text-center">
              <p className="text-sm font-semibold text-ink">{t('Aucun résultat pour « {q} »', { q: query.trim() })}</p>
              <p className="text-xs text-ink-mute mt-1">{t('Essayez un nom, un numéro de téléphone, une adresse ou un no de soumission.')}</p>
            </div>
          )}
          {results.quotes.length > 0 && <p className="label-caps px-3 pt-2 pb-1">{t('Soumissions')}</p>}
          {results.quotes.map((q) => (
            <button key={q.id} onClick={() => go(`/soumissions/${q.id}`)} className="w-full flex items-center gap-3 px-3 py-2 rounded-md hover:bg-sand text-left">
              <FilePenLine className="w-4 h-4 text-ink-mute shrink-0" />
              <span className="text-sm font-semibold text-ink tnum w-16 shrink-0">{q.no}</span>
              <span className="text-sm text-ink-secondary truncate flex-1 min-w-0">{[fullName(clientById(q.clientId)!), q.city].filter(Boolean).join(' · ')}</span>
              <StatusBadge status={q.status} company={q.company} />
              <span className="text-sm font-semibold tnum shrink-0 sm:w-24 text-right">{money(q.amount, false)}</span>
            </button>
          ))}
          {results.clients.length > 0 && <p className="label-caps px-3 pt-3 pb-1">{t('Clients')}</p>}
          {results.clients.map((c) => (
            <button key={c.id} onClick={() => go(`/clients/${c.id}`)} className="w-full flex items-center gap-3 px-3 py-2 rounded-md hover:bg-sand text-left">
              <Users className="w-4 h-4 text-ink-mute shrink-0" />
              {/* Name, then phone (from sm) and e-mail in set widths, so the rows line up; a long e-mail ends in « … ». */}
              <span className="text-sm font-semibold text-ink truncate flex-1 min-w-0" title={fullName(c)}>
                {fullName(c)}
              </span>
              <span className="hidden sm:block text-xs text-ink-mute tnum w-28 shrink-0 truncate">{c.mobile ?? c.phone ?? '—'}</span>
              <span className={cn('text-xs truncate w-[45%] sm:w-56 shrink-0', c.email ? 'text-ink-mute' : 'text-ink-faint')} title={c.email}>
                {c.email || '—'}
              </span>
            </button>
          ))}
          {results.leads.length > 0 && (
            <>
              <p className="label-caps px-3 pt-3 pb-1">{t('Leads')}</p>
              {results.leads.map((l) => (
                <button key={l.id} onClick={() => go(`/leads/${l.id}`)} className="w-full flex items-center gap-3 px-3 py-2 rounded-md hover:bg-sand text-left">
                  <Inbox className="w-4 h-4 text-ink-mute shrink-0" />
                  <span className="text-sm font-semibold text-ink truncate flex-1 min-w-0" title={l.name}>
                    {l.name || t('Lead sans nom')}
                  </span>
                  <span className="hidden sm:block text-xs text-ink-mute tnum w-28 shrink-0 truncate">{l.phone || '—'}</span>
                  <span className="text-xs text-ink-mute truncate w-[45%] sm:w-56 shrink-0">{[t(l.status), l.city].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** One-line description of what the user can see, under their name. */
function accessLine(a: Account) {
  if (a.role === 'admin') return t('Administrateur · accès à tous les comptes')
  const where = COMPANIES.every((c) => a.companies.includes(c.id)) ? t('Toutes les compagnies') : a.companies.map((c) => t(ALL_COMPANIES.find((x) => x.id === c)!.short)).join(', ')
  return `${t(ROLE_LABELS[a.role])} · ${where}`
}

/** Leave "Voir comme…" and go back to the admin's own account. */
function useViewAs() {
  const { user, impersonate } = useAuth()
  const navigate = useNavigate()
  const origin = viewAsOrigin()
  const active = !API_MODE && !!origin && origin !== user?.id && ACCOUNTS.some((a) => a.id === origin)
  return {
    active,
    origin: active ? ACCOUNTS.find((a) => a.id === origin)! : null,
    start: (id: string) => {
      if (!user) return
      // No API for previewing another user yet: switching would keep the admin's own access to the real data.
      if (API_MODE) {
        toast(t('« Voir comme… » n’est pas encore disponible avec les données réelles.'))
        return
      }
      if (!viewAsOrigin()) setViewAsOrigin(user.id)
      impersonate(id)
      navigate('/')
      toast(t('Aperçu : vous voyez l’application comme {name}', { name: ACCOUNTS.find((a) => a.id === id)!.name }))
    },
    stop: () => {
      if (!origin) return
      setViewAsOrigin(null)
      impersonate(origin)
      navigate('/')
    },
  }
}

/** Sidebar footer: signed-in user, profile and sign-out (« Revenir à » only if an older « voir comme » session is still on). */
function UserMenu({ onNavigate }: { onNavigate: () => void }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const viewAs = useViewAs()
  const [open, setOpen] = useState(false)
  if (!user) return null
  const rep = repById(user.repId)
  const close = () => setOpen(false)
  const go = (to: string) => {
    close()
    onNavigate()
    navigate(to)
  }
  const signOut = () => {
    close()
    setViewAsOrigin(null)
    logout()
    navigate('/connexion', { replace: true })
  }
  return (
    <div className="relative mt-2">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn('w-full flex items-center gap-3 px-3 py-2 rounded-md text-left transition-colors', open ? 'bg-sand' : 'hover:bg-sand')}
      >
        <Avatar name={user.name} size="md" color={rep?.color} />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-ink-secondary truncate">{user.name}</span>
          <span className="block text-2xs text-ink-mute truncate">{accessLine(user)}</span>
        </span>
        <ChevronsUpDown className="w-3.5 h-3.5 text-ink-faint shrink-0" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} />
          <div className="absolute left-0 bottom-full mb-2 z-50 w-full min-w-[14rem] bg-white rounded-lg border border-hairline shadow-float py-1 menu-in" role="menu">
            <div className="px-3 py-2 border-b border-hairline mb-1">
              <p className="text-xs font-semibold text-ink truncate">{user.email}</p>
              <p className="text-2xs text-ink-mute">{t(ROLE_LABELS[user.role])}</p>
            </div>
            <button role="menuitem" onClick={() => go('/profil')} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-ink-secondary hover:bg-sand">
              <UserRound className="w-4 h-4 text-ink-mute" />
              {t('Mon profil')}
            </button>
            {viewAs.active && viewAs.origin && (
              <button
                role="menuitem"
                onClick={() => {
                  close()
                  onNavigate()
                  viewAs.stop()
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-ink-secondary hover:bg-sand"
              >
                <Undo2 className="w-4 h-4 text-ink-mute" />
                {t('Revenir à {name}', { name: viewAs.origin.name })}
              </button>
            )}
            <div className="border-t border-hairline mt-1 pt-1">
              <button role="menuitem" onClick={signOut} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-ink-secondary hover:bg-sand">
                <LogOut className="w-4 h-4 text-ink-mute" />
                {t('Se déconnecter')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/** Thin bar shown while an admin previews the app as someone else. */
function ViewAsBanner() {
  const { user } = useAuth()
  const viewAs = useViewAs()
  if (!viewAs.active || !user) return null
  return (
    <div className="bg-ink text-white text-xs px-4 md:px-6 py-2 flex items-center gap-3">
      <Eye className="w-3.5 h-3.5 shrink-0 opacity-80" />
      <span className="flex-1 min-w-0 truncate">{t('Aperçu comme {name} · {role}', { name: user.name, role: t(ROLE_LABELS[user.role]) })}</span>
      <button onClick={viewAs.stop} className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80">
        {t('Revenir à mon compte')}
      </button>
    </div>
  )
}

function Toaster() {
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    onToast((m) => {
      setMessage(m)
      window.setTimeout(() => setMessage(null), 2600)
    })
  }, [])
  if (!message) return null
  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] bg-ink text-white text-sm font-medium px-4 py-2.5 rounded-lg shadow-float menu-in flex items-center gap-2">
      <span className="w-1.5 h-1.5 rounded-full bg-lime" />
      {message}
    </div>
  )
}

export default function AppLayout() {
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const { setPaletteOpen, scope } = useApp()
  const { can } = useAuth()
  useStore()
  // With the server: the quote statuses' names, colours, order and follow-up switch of the companies shown.
  useQuoteStatusSync(scope === 'all' ? COMPANIES.filter((c) => roleIn(c.id) && companyUuid(c.id)).map((c) => c.id) : companyUuid(scope) ? [scope] : [])

  // Back from previewing a client's portal (which opens in the client's language): restore the rep's own language.
  const restoreStaffLanguage = useRestoreStaffLanguage()
  useEffect(() => {
    restoreStaffLanguage()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const adminNav = ADMIN_NAV.filter((it) => !it.perm || it.perm.some(can))

  useEffect(() => {
    setMenuOpen(false)
    window.scrollTo(0, 0)
    document.querySelector('main')?.scrollTo(0, 0)
  }, [location.pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
      }
      if (e.key === 'Escape') setPaletteOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [setPaletteOpen])

  const sidebar = (
    <div className="flex flex-col h-full bg-white">
      <div className="h-16 px-3 flex items-center gap-1 shrink-0 border-b border-hairline">
        <CompanySwitcher onPick={() => setMenuOpen(false)} />
        <button className="md:hidden p-1.5 rounded-md text-ink-mute hover:bg-sand" onClick={() => setMenuOpen(false)} aria-label={t('Fermer le menu')}>
          <X className="w-4 h-4" />
        </button>
      </div>
      <nav className="flex-1 px-3 py-4 overflow-y-auto nav-scroll space-y-5">
        {NAV_GROUPS.map((g) => (
          <div key={g.label} className="space-y-0.5">
            <p className="label-caps px-3 pb-1.5">{t(g.label)}</p>
            {g.items.map((it) => (
              <div key={it.href} className="space-y-0.5">
                <NavItem item={it} />
                {it.children && location.pathname.startsWith(it.href) && (
                  <div className="ml-5 pl-2 border-l border-hairline space-y-0.5">
                    {it.children.map((c) => (
                      <NavItem key={c.href} item={c} sub />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </nav>
      <div className="shrink-0 border-t border-hairline px-3 py-3 space-y-0.5">
        {adminNav.some((it) => it.href.includes('?')) && <p className="label-caps px-3 pb-1.5">{t('Administration')}</p>}
        {adminNav.map((it) => (
          <NavItem key={it.name} item={it} />
        ))}
        <UserMenu onNavigate={() => setMenuOpen(false)} />
      </div>
    </div>
  )

  return (
    <div className="min-h-dvh bg-sand flex font-sans">
      <aside className={cn('fixed md:sticky top-0 left-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)] bg-white w-60 border-r border-hairline shrink-0 transition-transform duration-300', menuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0')}>{sidebar}</aside>
      {menuOpen && <div className="fixed inset-0 bg-black/30 z-40 md:hidden" onClick={() => setMenuOpen(false)} />}
      <div className="flex-1 flex flex-col min-w-0">
        <ViewAsBanner />
        <header className="h-16 bg-white border-b border-hairline flex items-center gap-2 sm:gap-3 px-3 sm:px-4 md:px-6 sticky top-0 z-30">
          <button onClick={() => setMenuOpen(true)} className="md:hidden p-2 -ml-2 text-ink-mute hover:bg-sand rounded-md" aria-label={t('Menu')}>
            <Menu className="w-5 h-5" />
          </button>
          <button onClick={() => setMenuOpen(true)} className="md:hidden shrink-0 h-9 flex items-center" aria-label={t('Changer de compagnie')}>
            {scope === 'all' ? <Wordmark sub={false} /> : <CompanyLogo id={scope} className="h-5 sm:h-6 max-w-[80px] sm:max-w-[96px]" />}
          </button>
          {/* Phones: an icon button (the bar is too narrow for a field); wider screens: the full search field. */}
          <button onClick={() => setPaletteOpen(true)} aria-label={t('Rechercher…')} className="flex-none w-9 justify-center sm:flex-1 sm:w-auto sm:justify-start min-w-0 max-w-xl h-9 sm:px-3 rounded-md bg-sand hover:bg-stone transition-colors flex items-center gap-2 text-sm text-ink-faint text-left">
            <Search className="w-4 h-4 text-ink-mute" />
            <span className="flex-1 truncate hidden sm:block">{t('Rechercher un client, une adresse, un no…')}</span>
            <kbd className="hidden sm:inline text-2xs text-ink-mute bg-white px-1.5 py-0.5 rounded border border-hairline">⌘ K</kbd>
          </button>
          <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
            {API_MODE && <SyncBadge />}
            <LanguageSwitch />
            <NewMenu />
          </div>
        </header>
        <main className="flex-1 min-w-0 pb-[env(safe-area-inset-bottom)]">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
        {/* The "demo data" footer belongs to the demo build only. */}
        {!API_MODE && (
          <footer className="px-6 py-4 text-2xs text-ink-faint flex items-center justify-between border-t border-hairline bg-white/40">
            <span>{t('Maquette interactive · données fictives')}</span>
          </footer>
        )}
      </div>
      <CommandPalette />
      <CreateHost />
      <ConfirmHost />
      {API_MODE && <CalendarReturn />}
      <Toaster />
    </div>
  )
}

/** Background loading of the data (API mode): first load still filling in, refresh in progress, or refresh failed. */
function SyncBadge() {
  useStore()
  const { state } = REF.sync
  if (state === 'idle') return null
  if (state === 'error')
    return (
      <button onClick={retrySync} title={t('Les données affichées sont celles enregistrées sur cet appareil.')} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-tone-warn-soft text-tone-warn-ink text-xs font-semibold hover:opacity-90">
        <CloudOff className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">{t('Mise à jour impossible · Réessayer')}</span>
        <RefreshCw className="w-3.5 h-3.5 sm:hidden" />
      </button>
    )
  return (
    <span role="status" title={state === 'loading' ? t('Les listes se complètent en arrière-plan.') : t('Les données de cet appareil sont affichées pendant la mise à jour.')} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-sand text-ink-mute text-xs font-medium">
      <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
      <span className="hidden sm:inline">{state === 'loading' ? t('Chargement des données…') : t('Mise à jour…')}</span>
    </span>
  )
}
