/**
 * The SMS inbox with the backend (GET /conversations): threads visible to the user (a representative: their own
 * leads and their company's clients), latest activity first, re-read every 20 s. A thread opens on the right with its
 * texts and the quote e-mails sent to the client; replies go out by SMS from the company's number.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, Eye, Inbox, LoaderCircle, Mail, MapPin, MessageSquare, Phone, Search, UserRound, X } from 'lucide-react'
import * as api from '../../api/endpoints'
import { errorMessage } from '../../api/http'
import type { ApiConversation } from '../../api/types'
import { useAccess } from '../../auth/access'
import { ApiThreadView } from '../../components/api-thread'
import { ErrorState, SkeletonRows } from '../../components/states'
import { Avatar, Badge, CompanyBadge, Empty, StatusBadge } from '../../components/ui'
import { inScope, useApp } from '../../context/AppContext'
import { companySlug, companyUuid } from '../../data/api-sync'
import { conversationName, emailView, listTime, usePoll, useThread } from '../../data/conversations-api'
import { leadById } from '../../data/leads'
import { QUOTES, clientById, clientLang, type CompanyId } from '../../data/mock'
import { useStore } from '../../data/store'
import { t } from '../../i18n'
import { cn, money } from '../../lib/utils'

type Filter = 'all' | 'unread'

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

export default function ApiConversations() {
  useStore()
  const { scope } = useApp()
  const access = useAccess()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<ApiConversation[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [pane, setPane] = useState<'list' | 'thread'>('list')
  const [contactOpen, setContactOpen] = useState(false)

  const params = useMemo(() => ({ company: scope === 'all' ? undefined : companyUuid(scope), unread: filter === 'unread' ? true : undefined }), [scope, filter])

  /** The first page; `quiet` (polling) keeps the pages already loaded and replaces the rows it holds. */
  const load = useCallback(
    async (quiet: boolean) => {
      try {
        if (!quiet) setStatus('loading')
        const page = await api.listConversations({ ...params, limit: 50 })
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
      const page = await api.listConversations({ ...params, cursor, limit: 50 })
      setRows((prev) => [...prev, ...page.items.filter((r) => !prev.some((p) => p.id === r.id))])
      setCursor(page.next_cursor)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setMore(false)
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return rows
      .filter((r) => {
        const slug = companySlug(r.company_id)
        return !slug || inScope(scope, slug)
      })
      .filter((r) => !q || conversationName(r).toLowerCase().includes(q) || (r.last_message_body ?? '').toLowerCase().includes(q) || (digits.length >= 3 && (r.phone ?? '').replace(/\D/g, '').includes(digits)))
  }, [rows, query, scope])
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
    <div className="h-[calc(100vh-4rem)] flex bg-sand">
      <div className={cn('w-full md:w-80 lg:w-96 bg-white border-r border-hairline flex flex-col shrink-0', pane === 'thread' && 'hidden md:flex')}>
        <div className="p-4 border-b border-hairline space-y-3">
          <h1 className="text-xl font-semibold text-ink">{access.seesAll.conversations ? t('Conversations') : t('Vos conversations')}</h1>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Nom, téléphone ou message')} className="form-input pl-9 h-9 bg-sand border-transparent" />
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
            <span className="ml-auto self-center text-2xs text-ink-mute inline-flex items-center gap-1">
              <MessageSquare className="w-3 h-3" />
              {t('Textos')}
            </span>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {status === 'loading' ? (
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
              {cursor && (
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
        <ThreadPane key={active.id} c={active} onBack={() => setPane('list')} onContact={() => setContactOpen(true)} hidden={pane === 'list'} />
      ) : (
        <div className="flex-1 hidden md:flex items-center justify-center">
          <Empty icon={MessageSquare} title={t('Aucune conversation sélectionnée')} />
        </div>
      )}

      {active && (
        <aside className="hidden xl:block w-80 bg-white border-l border-hairline overflow-y-auto shrink-0">
          <ContactPanel c={active} />
        </aside>
      )}
      {active && contactOpen && (
        <div className="fixed inset-0 z-[60] xl:hidden flex justify-end">
          <div className="absolute inset-0 bg-black/30" onClick={() => setContactOpen(false)} />
          <div className="relative w-full max-w-sm h-full bg-white overflow-y-auto menu-in">
            <ContactPanel c={active} onClose={() => setContactOpen(false)} />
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
      <div className="relative shrink-0">
        <Avatar name={name} size="md" />
        <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-white shadow-card flex items-center justify-center">
          <MessageSquare className="w-3 h-3 text-ink-mute" />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className={cn('text-sm truncate flex-1', r.unread_count ? 'font-bold text-ink' : 'font-semibold text-ink-secondary')}>{name}</p>
          <span className="text-2xs text-ink-mute shrink-0">{listTime(r.last_message_at ?? r.activity_at)}</span>
        </div>
        <p className={cn('text-xs truncate mt-0.5', r.unread_count ? 'text-ink' : 'text-ink-mute')}>
          {r.last_message_body ? `${out ? t('Vous : ') : ''}${emailView(null, r.last_message_body).body.replace(/\s+/g, ' ')}` : t('Aucun message')}
        </p>
        {(showCompany || failed || r.unread_count > 0 || !r.client_id) && (
          <div className="flex items-center gap-1.5 mt-1.5">
            {showCompany && slug && <CompanyBadge id={slug} />}
            {!r.client_id && r.lead_id && <span className="badge bg-sand text-ink-mute !text-2xs !px-1.5">{t('Lead')}</span>}
            {failed && <span className="badge bg-tone-critical-soft text-tone-critical-ink !text-2xs !px-1.5">{t('Échec')}</span>}
            {r.unread_count > 0 && <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-primary text-white text-2xs font-bold flex items-center justify-center tnum">{r.unread_count}</span>}
          </div>
        )}
      </div>
    </button>
  )
}

function ThreadPane({ c, onBack, onContact, hidden }: { c: ApiConversation; onBack: () => void; onContact: () => void; hidden: boolean }) {
  const state = useThread({ id: c.id })
  const name = conversationName(c)
  const company = companySlug(c.company_id) as CompanyId | undefined
  const client = clientById(c.client_id ?? undefined)
  return (
    <div className={cn('flex-1 flex flex-col min-w-0', hidden && 'hidden md:flex')}>
      <div className="h-16 bg-white border-b border-hairline px-3 md:px-5 flex items-center gap-3 shrink-0">
        <button onClick={onBack} className="md:hidden p-1.5 rounded-md hover:bg-sand" aria-label={t('Retour')}>
          <ChevronLeft className="w-5 h-5" />
        </button>
        <Avatar name={name} size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink truncate">{name}</p>
          <p className="text-2xs text-ink-mute truncate tnum">{c.phone ?? t('Aucun numéro')}</p>
        </div>
        {c.phone && (
          <a href={telHref(c.phone)} className="btn btn-xs btn-secondary" aria-label={t('Appeler')} title={t('Appeler')}>
            <Phone className="w-3.5 h-3.5" />
          </a>
        )}
        <button onClick={onContact} className="btn btn-xs btn-secondary xl:hidden" aria-label={t('Fiche')}>
          <UserRound className="w-3.5 h-3.5" />
        </button>
      </div>
      <ApiThreadView state={state} name={name} company={company} lang={clientLang(client)} className="flex-1" />
    </div>
  )
}

/** The contact beside the thread: phone, e-mail, address, their latest quote and a link to their file. */
function ContactPanel({ c, onClose }: { c: ApiConversation; onClose?: () => void }) {
  const access = useAccess()
  const name = conversationName(c)
  const client = clientById(c.client_id ?? undefined)
  const lead = c.lead_id ? leadById(c.lead_id) : undefined
  const email = client?.email || lead?.email
  const address = client ? [[client.no, client.street].filter(Boolean).join(', '), client.city].filter(Boolean).join(', ') : lead?.city
  const quote = client ? QUOTES.filter((q) => q.clientId === client.id && access.quote(q)).sort((a, b) => (a.date < b.date ? 1 : -1))[0] : undefined
  const href = c.client_id ? `/clients/${c.client_id}` : c.lead_id ? `/leads/${c.lead_id}` : undefined
  const slug = companySlug(c.company_id)
  return (
    <div className="p-5 space-y-5">
      <div className="flex items-center gap-3">
        <Avatar name={name} size="lg" />
        <div className="flex-1 min-w-0">
          <p className="text-md font-semibold text-ink truncate">{name}</p>
          <div className="flex items-center gap-1.5 mt-0.5">
            {slug && <CompanyBadge id={slug} />}
            <Badge tone="neutral">{c.client_id ? t('Client') : t('Lead')}</Badge>
          </div>
        </div>
        {onClose && (
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-sand xl:hidden" aria-label={t('Fermer')}>
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      <div className="space-y-2 text-sm text-ink-secondary">
        {c.phone && (
          <a href={telHref(c.phone)} className="flex items-center gap-2 tnum hover:text-primary-press">
            <Phone className="w-4 h-4 text-ink-mute shrink-0" />
            {c.phone}
          </a>
        )}
        {email && (
          <a href={`mailto:${email}`} className="flex items-center gap-2 min-w-0 hover:text-primary-press">
            <Mail className="w-4 h-4 text-ink-mute shrink-0" />
            <span className="truncate">{email}</span>
          </a>
        )}
        {address && (
          <p className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-ink-mute shrink-0" />
            {address}
          </p>
        )}
      </div>
      {quote && (
        <Link to={`/soumissions/${quote.id}`} className="block rounded-xl border border-hairline p-4 hover:border-primary transition-colors">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-ink tnum">{quote.no}</p>
            <StatusBadge status={quote.status} />
          </div>
          <p className="text-xl font-semibold tnum mt-1">{money(quote.amount, false)}</p>
          {quote.views > 0 && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-primary-press font-semibold">
              <Eye className="w-3.5 h-3.5" />
              {t('Ouverte {n} fois', { n: quote.views })}
            </p>
          )}
        </Link>
      )}
      {href && (
        <Link to={href} className="btn btn-sm btn-secondary w-full">
          <UserRound className="w-4 h-4" />
          {t('Ouvrir la fiche')}
        </Link>
      )}
    </div>
  )
}
