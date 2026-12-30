/**
 * The SMS inbox with the backend (GET /conversations): threads visible to the user (a representative: their own
 * leads and their company's clients), latest activity first, re-read every 20 s. A thread opens on the right with its
 * texts and the quote e-mails sent to the client; replies go out by SMS from the company's number.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Inbox, LoaderCircle, MessageSquare, Phone, Search } from 'lucide-react'
import * as api from '../../api/endpoints'
import { errorMessage } from '../../api/http'
import type { ApiConversation } from '../../api/types'
import { useAccess } from '../../auth/access'
import { ApiThreadView } from '../../components/api-thread'
import { ErrorState, SkeletonRows } from '../../components/states'
import { Avatar, CompanyBadge, Empty, RecordLink } from '../../components/ui'
import { ContactSidePanel, PANEL_VIEWS, recordHref, type PanelView } from './ContactSidePanel'
import { inScope, useApp } from '../../context/AppContext'
import { companySlug, companyUuid, isHiddenCompanyId } from '../../data/api-sync'
import { conversationName, emailView, listTime, usePoll, useThread } from '../../data/conversations-api'
import { QUOTES, clientById, clientLang, repById, type CompanyId } from '../../data/mock'
import { leadById } from '../../data/leads'
import { scopeReps } from '../../data/reps'
import { Dropdown } from '../../components/dropdown'
import { useStore } from '../../data/store'
import { t } from '../../i18n'
import { cn } from '../../lib/utils'
import { formatPhone } from '../../api/mappers'

type Filter = 'all' | 'unread'

const NO_OWNER = '__none'

/**
 * Reps of a client (on its quotes) or of a lead, read from the server (GET /clients/:id, GET /leads/:id) when the owner
 * filter is used: the quotes are no longer all on this device. Kept for the visit.
 */
const ownerCache = new Map<string, string[]>()
const ownerKey = (c: ApiConversation) => (c.client_id ? `c:${c.client_id}` : c.lead_id ? `l:${c.lead_id}` : '')
async function readOwners(rows: ApiConversation[]) {
  const todo = [...new Set(rows.map(ownerKey))].filter((k) => k && !ownerCache.has(k))
  // A few at a time, so a long list does not flood the server.
  for (let i = 0; i < todo.length; i += 4)
    await Promise.all(
      todo.slice(i, i + 4).map(async (k) => {
        try {
          if (k.startsWith('c:')) {
            const d = await api.getClient(k.slice(2))
            ownerCache.set(k, [...new Set(d.quotes_by_company.flatMap((g) => g.quotes.map((q) => q.assigned_user_id)).filter((x): x is string => !!x))])
          } else {
            const l = await api.getLead(k.slice(2))
            ownerCache.set(k, l.assigned_user_id ? [l.assigned_user_id] : [])
          }
        } catch {
          ownerCache.set(k, [])
        }
      }),
    )
}

/** The reps a chat belongs to: every rep assigned to one of the client's quotes, else the lead's rep. */
function ownersOf(c: ApiConversation): string[] {
  const known = ownerCache.get(ownerKey(c))
  if (known) return known
  if (c.client_id) return [...new Set(QUOTES.filter((q) => q.clientId === c.client_id && q.repId).map((q) => q.repId))]
  const rep = c.lead_id ? leadById(c.lead_id)?.repId : undefined
  return rep ? [rep] : []
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
/** A page of chats without those of hidden companies. */
const visiblePage = <P extends { items: ApiConversation[] }>(p: P): P => ({ ...p, items: p.items.filter((c) => !isHiddenCompanyId(c.company_id)) })

export default function ApiConversations() {
  const version = useStore()
  const { scope } = useApp()
  const access = useAccess()
  const [filter, setFilter] = useState<Filter>('all')
  // '' = every owner; NO_OWNER = chats whose contact has no rep yet.
  const [owner, setOwner] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<ApiConversation[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [pane, setPane] = useState<'list' | 'thread'>('list')
  // The side panel is closed until the user picks one of its views (contact, quotes, notes).
  const [panel, setPanel] = useState<PanelView | null>(null)

  const params = useMemo(() => ({ company: scope === 'all' ? undefined : companyUuid(scope), unread: filter === 'unread' ? true : undefined }), [scope, filter])

  /** The first page; `quiet` (polling) keeps the pages already loaded and replaces the rows it holds. */
  const load = useCallback(
    async (quiet: boolean) => {
      try {
        if (!quiet) setStatus('loading')
        const page = visiblePage(await api.listConversations({ ...params, limit: 50 }))
        setRows((prev) => {
          if (!quiet) return page.items
          const fresh = new Map(page.items.map((r) => [r.id, r]))
          const rest = prev.filter((r) => !fresh.has(r.id))
          return [...page.items, ...rest].sort((a, b) => (a.activity_at < b.activity_at ? 1 : -1))
        })
        if (!quiet) setCursor(page.next_cursor)
        setStatus('ready')
      } catch (e) {
        if (!quiet) {
          setError(errorMessage(e))
          setStatus('error')
        }
      }
    },
    [params],
  )
  useEffect(() => void load(false), [load])
  usePoll(() => void load(true), status === 'ready')

  const loadMore = async () => {
    if (!cursor || more) return
    setMore(true)
    try {
      const page = visiblePage(await api.listConversations({ ...params, cursor, limit: 50 }))
      setRows((prev) => [...prev, ...page.items.filter((r) => !prev.some((p) => p.id === r.id))])
      setCursor(page.next_cursor)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setMore(false)
    }
  }

  // Owners of each chat: the reps on the client's quotes (as « Responsable » on the client), or the lead's rep. Read
  // from the server only once the filter is used.
  const [ownersRead, setOwnersRead] = useState(0)
  const [readingOwners, setReadingOwners] = useState(false)
  useEffect(() => {
    if (!owner) return
    let live = true
    setReadingOwners(true)
    void readOwners(rows).finally(() => {
      if (!live) return
      setReadingOwners(false)
      setOwnersRead((n) => n + 1)
    })
    return () => {
      live = false
    }
  }, [owner, rows])
  const ownersById = useMemo(() => new Map(rows.map((r) => [r.id, ownersOf(r)])), [rows, version, ownersRead]) // eslint-disable-line react-hooks/exhaustive-deps
  // The reps of the companies in scope (and anyone already seen as an owner).
  // QA #86: someone who sees only their own conversations is offered only the owners of those (other reps showed
  // an empty list); managers get every rep of the companies shown.
  const seesAllConv = access.seesAll.conversations
  const ownerOptions = useMemo(() => {
    const ids = new Set([...(seesAllConv ? scopeReps(scope).map((r) => r.id) : []), ...[...ownersById.values()].flat()])
    return [...ids].map((id) => ({ id, name: repById(id)?.name ?? '—' })).sort((a, b) => a.name.localeCompare(b.name))
  }, [ownersById, scope, seesAllConv])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return rows
      .filter((r) => {
        const slug = companySlug(r.company_id)
        return !slug || inScope(scope, slug)
      })
      .filter((r) => {
        if (!owner) return true
        const ids = ownersById.get(r.id) ?? []
        return owner === NO_OWNER ? ids.length === 0 : ids.includes(owner)
      })
      .filter((r) => !q || conversationName(r).toLowerCase().includes(q) || (r.last_message_body ?? '').toLowerCase().includes(q) || (digits.length >= 3 && (r.phone ?? '').replace(/\D/g, '').includes(digits)))
  }, [rows, query, scope, owner, ownersById])
  // Nothing opens by itself: opening a thread marks it read.
  const active = rows.find((r) => r.id === activeId)
  const unreadCount = rows.filter((r) => r.unread_count > 0).length

  const open = (id: string) => {
    setActiveId(id)
    setPane('thread')
    // The thread is marked read when it loads (useThread); the list follows at once.
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, unread_count: 0 } : r)))
  }

  return (
    <div className="h-[calc(100dvh-4rem)] flex bg-sand">
      {/* Below xl (phones, tablets, small laptops) the list and the chat take turns, full width, like on a phone; from xl they sit side by side. */}
      <div className={cn('w-full xl:w-96 bg-white border-r border-hairline flex flex-col shrink-0', pane === 'thread' && 'hidden xl:flex')}>
        <div className="p-4 border-b border-hairline space-y-3">
          <h1 className="text-xl font-semibold text-ink">{access.seesAll.conversations ? t('Conversations') : t('Vos conversations')}</h1>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Rechercher…')} className="form-input pl-9 h-9 bg-sand border-transparent" />
          </div>
          <div className="flex gap-1">
            {(
              [
                ['all', 'Tous'],
                ['unread', 'Non lus'],
              ] as [Filter, string][]
            ).map(([v, label]) => (
              <button key={v} onClick={() => setFilter(v)} className={cn('h-7 px-2.5 rounded-md text-xs font-semibold whitespace-nowrap flex items-center gap-1', filter === v ? 'bg-ink text-white' : 'bg-sand text-ink-mute hover:text-ink')}>
                {t(label)}
                {v === 'unread' && unreadCount > 0 && <span className="tnum opacity-70">{unreadCount}</span>}
              </button>
            ))}
            <Dropdown
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              className={cn('form-input h-7 py-0 pl-2 text-xs ml-auto w-auto max-w-[11rem]', owner && 'border-primary text-primary-press font-semibold')}
              aria-label={t('Filtrer par responsable')}
              title={t('Filtrer par responsable')}
            >
              <option value="">{t('Tous les responsables')}</option>
              {ownerOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value={NO_OWNER}>{t('Non assigné')}</option>
            </Dropdown>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {status === 'loading' || (owner && readingOwners) ? (
            <SkeletonRows rows={7} />
          ) : status === 'error' ? (
            <ErrorState onRetry={() => void load(false)}>{error}</ErrorState>
          ) : visible.length === 0 ? (
            <Empty icon={Inbox} title={t('Aucune conversation')}>
              {query || filter === 'unread' ? t('Changez de filtre ou de compagnie.') : t('Les textos avec vos clients et vos leads apparaîtront ici. Écrivez-leur depuis leur fiche.')}
            </Empty>
          ) : (
            <>
              {visible.map((r) => (
                <ThreadRow key={r.id} r={r} active={active?.id === r.id} showCompany={scope === 'all'} onOpen={() => open(r.id)} />
              ))}
              {/* QA #47: the server has no conversation search, so a search filters what is loaded: « Charger plus » would
                  page the unfiltered list and seem to do nothing. Said instead of offered. */}
              {cursor && query.trim() && <p className="p-3 text-center text-2xs text-ink-mute">{t('La recherche porte sur les conversations récentes déjà chargées.')}</p>}
              {cursor && !query.trim() && (
                <div className="p-3 flex justify-center">
                  <button className="btn btn-xs btn-secondary" onClick={() => void loadMore()} disabled={more}>
                    {more && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
                    {t('Charger plus')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {active ? (
        <ThreadPane key={active.id} c={active} onBack={() => setPane('list')} panel={panel} onPanel={(v) => setPanel((cur) => (cur === v ? null : v))} hidden={pane === 'list'} />
      ) : (
        <div className="flex-1 hidden xl:flex items-center justify-center">
          <Empty icon={MessageSquare} title={t('Aucune conversation sélectionnée')} />
        </div>
      )}

      {active && panel && (
        <aside className="hidden xl:block w-80 bg-white border-l border-hairline shrink-0">
          <ContactSidePanel key={active.id} c={active} view={panel} onView={setPanel} onClose={() => setPanel(null)} />
        </aside>
      )}
      {active && panel && (
        // Phones: a centred popup that scrolls inside itself; tablets: a drawer from the right; from xl: the side column.
        <div className="fixed inset-0 z-[60] xl:hidden flex items-center justify-center p-3 md:p-0 md:items-stretch md:justify-end">
          <div className="absolute inset-0 bg-black/30" onClick={() => setPanel(null)} />
          <div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-md md:max-w-sm h-[min(36rem,calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] md:h-full bg-white rounded-2xl md:rounded-none shadow-xl md:shadow-none overflow-hidden menu-in"
          >
            <ContactSidePanel key={active.id} c={active} view={panel} onView={setPanel} onClose={() => setPanel(null)} tabs />
          </div>
        </div>
      )}
    </div>
  )
}

function ThreadRow({ r, active, showCompany, onOpen }: { r: ApiConversation; active: boolean; showCompany: boolean; onOpen: () => void }) {
  const name = conversationName(r)
  const slug = companySlug(r.company_id)
  const out = r.last_message_direction === 'outbound'
  const failed = r.last_message_status === 'failed'
  return (
    <button onClick={onOpen} className={cn('w-full text-left px-4 py-3 border-b border-hairline flex gap-3 transition-colors', active ? 'bg-primary-wash' : 'hover:bg-sand')}>
      <div className="shrink-0">
        <Avatar name={name} size="md" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className={cn('text-sm truncate min-w-0', r.unread_count ? 'font-bold text-ink' : 'font-semibold text-ink-secondary')}>{name}</p>
          {!r.client_id && r.lead_id && <span className="badge bg-sand text-ink-mute !text-2xs !px-1.5 shrink-0">{t('Lead')}</span>}
          <span className="flex-1" />
          <span className="text-2xs text-ink-mute shrink-0">{listTime(r.last_message_at ?? r.activity_at)}</span>
        </div>
        <p className={cn('text-xs truncate mt-0.5', r.unread_count ? 'text-ink' : 'text-ink-mute')}>
          {r.last_message_body ? `${out ? t('Vous : ') : ''}${emailView(null, r.last_message_body).body.replace(/\s+/g, ' ')}` : t('Aucun message')}
        </p>
        {((showCompany && slug) || failed || r.unread_count > 0) && (
          <div className="flex items-center gap-1.5 mt-1.5">
            {showCompany && slug && <CompanyBadge id={slug} />}
            {failed && <span className="badge bg-tone-critical-soft text-tone-critical-ink !text-2xs !px-1.5">{t('Échec')}</span>}
            {r.unread_count > 0 && <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-primary text-white text-2xs font-bold flex items-center justify-center tnum">{r.unread_count}</span>}
          </div>
        )}
      </div>
    </button>
  )
}

function ThreadPane({ c, onBack, panel, onPanel, hidden }: { c: ApiConversation; onBack: () => void; panel: PanelView | null; onPanel: (v: PanelView) => void; hidden: boolean }) {
  const state = useThread({ id: c.id })
  const name = conversationName(c)
  const company = companySlug(c.company_id) as CompanyId | undefined
  const client = clientById(c.client_id ?? undefined)
  return (
    <div className={cn('flex-1 flex flex-col min-w-0', hidden && 'hidden xl:flex')}>
      <div className="h-16 bg-white border-b border-hairline px-3 md:px-5 flex items-center gap-3 shrink-0">
        <button onClick={onBack} className="xl:hidden p-1.5 rounded-md hover:bg-sand" aria-label={t('Retour')}>
          <ChevronLeft className="w-5 h-5" />
        </button>
        <Avatar name={name} size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink min-w-0 flex">
            <RecordLink to={recordHref(c)} title={c.client_id ? t('Ouvrir la fiche client') : t('Ouvrir le lead')}>
              {name}
            </RecordLink>
          </p>
          <p className="text-2xs text-ink-mute truncate tnum">{c.phone ? formatPhone(c.phone) : t('Aucun numéro')}</p>
        </div>
        {c.phone && (
          <a href={telHref(c.phone)} className="btn btn-xs btn-secondary" aria-label={t('Appeler')} title={t('Appeler')}>
            <Phone className="w-3.5 h-3.5" />
          </a>
        )}
        <div className="flex rounded-md border border-hairline-input overflow-hidden shrink-0" role="group" aria-label={t('Panneau du contact')}>
          {PANEL_VIEWS.map((v, i) => (
            <button
              key={v.id}
              onClick={() => onPanel(v.id)}
              aria-pressed={panel === v.id}
              title={t(v.label)}
              className={cn('h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-semibold', i > 0 && 'border-l border-hairline-input', panel === v.id ? 'bg-ink text-white' : 'bg-white text-ink-secondary hover:bg-sand')}
            >
              <v.icon className="w-3.5 h-3.5" />
              {/* Labels while there is room: with the panel open, icons only so the name keeps its place. */}
              <span className={cn('hidden', !panel && 'lg:inline')}>{t(v.label)}</span>
            </button>
          ))}
        </div>
      </div>
      <ApiThreadView state={state} name={name} company={company} lang={clientLang(client)} className="flex-1" />
    </div>
  )
}
