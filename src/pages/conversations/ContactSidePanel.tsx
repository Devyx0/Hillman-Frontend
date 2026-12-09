/**
 * The panel beside a conversation, closed until one of its three views is picked: the contact's details, all their
 * quotes (GET /clients/:id, or GET /leads/:id for a lead), and their notes (client or lead notes).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Languages, Mail, MapPin, Phone, StickyNote, UserRound, X } from 'lucide-react'
import * as api from '../../api/endpoints'
import { STATUS_FR, formatPhone, toNum } from '../../api/mappers'
import type { ApiConversation, QuoteStatus } from '../../api/types'
import { ApiNotes } from '../../components/ApiNotes'
import { ErrorState, SkeletonRows } from '../../components/states'
import { Avatar, Badge, CompanyBadge, Empty, RecordLink, StatusBadge, type Icon } from '../../components/ui'
import { companySlug } from '../../data/api-sync'
import { conversationName } from '../../data/conversations-api'
import { leadById } from '../../data/leads'
import { clientById, clientLang, type CompanyId } from '../../data/mock'
import { langName, locale, t } from '../../i18n'
import { cn, money } from '../../lib/utils'

export type PanelView = 'contact' | 'quotes' | 'notes'

export const PANEL_VIEWS: { id: PanelView; label: string; icon: Icon }[] = [
  { id: 'contact', label: 'Coordonnées', icon: UserRound },
  { id: 'quotes', label: 'Soumissions', icon: FileText },
  { id: 'notes', label: 'Notes', icon: StickyNote },
]

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
/** The record a conversation belongs to: the client, else the lead. */
export const recordHref = (c: ApiConversation) => (c.client_id ? `/clients/${c.client_id}` : c.lead_id ? `/leads/${c.lead_id}` : undefined)

/** `tabs`: the panel shows its own view switcher (the overlay on small screens, where the thread header is covered). */
export function ContactSidePanel({ c, view, onView, onClose, tabs }: { c: ApiConversation; view: PanelView; onView: (v: PanelView) => void; onClose: () => void; tabs?: boolean }) {
  const current = PANEL_VIEWS.find((v) => v.id === view)!
  return (
    <div className="flex flex-col h-full">
      <div className="h-16 px-3 border-b border-hairline flex items-center gap-1 shrink-0">
        {!tabs && (
          <p className="flex-1 min-w-0 pl-2 text-sm font-semibold text-ink inline-flex items-center gap-2">
            <current.icon className="w-4 h-4 text-ink-mute" />
            {t(current.label)}
          </p>
        )}
        <div className={cn('flex gap-1 flex-1 min-w-0', !tabs && 'hidden')}>
          {PANEL_VIEWS.map((v) => (
            <button
              key={v.id}
              onClick={() => onView(v.id)}
              className={cn('h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap', view === v.id ? 'bg-ink text-white' : 'text-ink-mute hover:text-ink hover:bg-sand')}
              aria-pressed={view === v.id}
            >
              <v.icon className="w-3.5 h-3.5" />
              {t(v.label)}
            </button>
          ))}
        </div>
        <button onClick={onClose} className="p-1.5 rounded-md hover:bg-sand shrink-0" aria-label={t('Fermer le panneau')} title={t('Fermer le panneau')}>
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {view === 'contact' && <ContactView c={c} />}
        {view === 'quotes' && <QuotesView c={c} />}
        {view === 'notes' && <NotesView c={c} />}
      </div>
    </div>
  )
}

function ContactView({ c }: { c: ApiConversation }) {
  const name = conversationName(c)
  const client = clientById(c.client_id ?? undefined)
  const lead = c.lead_id ? leadById(c.lead_id) : undefined
  const email = client?.email || lead?.email
  const address = client ? [[client.no, client.street].filter(Boolean).join(' '), [client.city, client.postal].filter(Boolean).join(' ')].filter(Boolean).join(', ') : lead?.city
  const slug = companySlug(c.company_id)
  const row = (I: Icon, label: string, value: ReactNode) => (
    <div className="flex items-start gap-2.5 min-w-0">
      <I className="w-4 h-4 text-ink-faint mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-2xs text-ink-mute">{label}</p>
        <div className="text-sm text-ink break-words">{value}</div>
      </div>
    </div>
  )
  return (
    <div className="p-5 space-y-5">
      <div className="flex items-center gap-3">
        <Avatar name={name} size="lg" />
        <div className="flex-1 min-w-0">
          <p className="text-md font-semibold text-ink min-w-0 flex">
            <RecordLink to={recordHref(c)} title={c.client_id ? t('Ouvrir la fiche client') : t('Ouvrir le lead')}>
              {name}
            </RecordLink>
          </p>
          <div className="flex items-center gap-1.5 mt-0.5">
            {slug && <CompanyBadge id={slug} />}
            <Badge tone="neutral">{c.client_id ? t('Client') : t('Lead')}</Badge>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        {row(
          Phone,
          t('Téléphone'),
          c.phone ? (
            <a href={telHref(c.phone)} className="text-primary-press hover:underline tnum">
              {formatPhone(c.phone)}
            </a>
          ) : (
            '—'
          ),
        )}
        {row(
          Mail,
          t('Courriel'),
          email ? (
            <a href={`mailto:${email}`} className="block truncate text-primary-press hover:underline" title={email}>
              {email}
            </a>
          ) : (
            '—'
          ),
        )}
        {row(
          MapPin,
          t('Adresse'),
          address ? (
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="text-primary-press hover:underline">
              {address}
            </a>
          ) : (
            '—'
          ),
        )}
        {client && row(Languages, t('Langue de communication'), langName(clientLang(client)))}
      </div>
    </div>
  )
}

type QuoteRow = { id: string; no: string; status: QuoteStatus; date: string; total: string; summary: string | null; company?: CompanyId }

function QuotesView({ c }: { c: ApiConversation }) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; rows: QuoteRow[] }>({ status: 'loading', rows: [] })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    const load = async (): Promise<QuoteRow[]> => {
      if (c.client_id) {
        const d = await api.getClient(c.client_id)
        return d.quotes_by_company.flatMap((g) =>
          g.quotes.map((q) => ({ id: q.id, no: q.display_number, status: q.status, date: q.quote_date, total: q.total_amount, summary: q.work_summary, company: companySlug(q.company_id) as CompanyId | undefined })),
        )
      }
      if (c.lead_id) {
        const d = await api.getLead(c.lead_id)
        return d.quotes.map((q) => ({ id: q.id, no: q.display_number, status: q.status, date: q.quote_date, total: q.total_amount, summary: null }))
      }
      return []
    }
    load().then(
      (rows) => live && setState({ status: 'ready', rows: rows.sort((a, b) => (a.date < b.date ? 1 : -1)) }),
      () => live && setState({ status: 'error', rows: [] }),
    )
    return () => {
      live = false
    }
  }, [c.client_id, c.lead_id, attempt])

  if (state.status === 'loading') return <SkeletonRows rows={3} />
  if (state.status === 'error') return <ErrorState onRetry={() => setAttempt((n) => n + 1)} />
  if (!state.rows.length) return <Empty icon={FileText} title={t('Aucune soumission')} />
  const showCompany = new Set(state.rows.map((r) => r.company)).size > 1
  return (
    <ul className="p-3 space-y-2">
      {state.rows.map((q) => (
        <li key={q.id}>
          <Link to={`/soumissions/${q.id}`} className="block rounded-xl border border-hairline p-3 hover:border-primary transition-colors">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink tnum flex items-center gap-1.5 min-w-0">
                <span className="truncate">{q.no}</span>
                {showCompany && q.company && <CompanyBadge id={q.company} />}
              </p>
              <StatusBadge status={STATUS_FR[q.status] ?? q.status} />
            </div>
            {q.summary && <p className="text-xs text-ink-mute mt-0.5 truncate">{q.summary}</p>}
            <div className="flex items-end justify-between gap-2 mt-1.5">
              <p className="text-lg font-semibold tnum">{money(toNum(q.total))}</p>
              <p className="text-2xs text-ink-mute tnum">{new Date(q.date + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function NotesView({ c }: { c: ApiConversation }) {
  const company = companySlug(c.company_id) as CompanyId | undefined
  if (c.client_id) return <ApiNotes subject="client" id={c.client_id} company={company} className="p-3 shadow-none rounded-none" />
  if (c.lead_id) return <ApiNotes subject="lead" id={c.lead_id} company={company} className="p-3 shadow-none rounded-none" />
  return <Empty icon={StickyNote} title={t('Aucune note')} />
}
