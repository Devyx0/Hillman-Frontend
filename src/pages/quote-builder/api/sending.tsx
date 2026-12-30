/**
 * Sending the quote to its client (POST /quotes/:id/send) and its automatic follow-ups (GET /quotes/:id/follow-ups,
 * « Arrêter les relances »), in API mode. The text of the e-mail / SMS is the company's « Envoi de soumission » template
 * (Paramètres → Modèles de messages) with the link to the quote; the PDF sent is a stored client PDF of the quote.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Ban, Check, Clock, Copy, ExternalLink, FileText, LoaderCircle, Mail, MessageSquare, Send, TriangleAlert, Workflow } from 'lucide-react'
import { useAuth } from '../../../auth/AuthContext'
import * as api from '../../../api/endpoints'
import { ApiError, errorMessage } from '../../../api/http'
import type { ApiConversationMessage, ApiDocument, ApiQuote, ApiQuoteFollowUps, ApiQuoteFollowUpStep, FollowUpStopReason, MessageChannel, MessageStatus, SendQuoteResult } from '../../../api/types'
import { BuilderSection, ToggleChip } from '../../../components/quote-shared'
import { confirmAction, ErrorState, Notice, SkeletonRows } from '../../../components/states'
import { Badge } from '../../../components/ui'
import { Dropdown } from '../../../components/dropdown'
import { clientById, type Tone } from '../../../data/mock'
import { locale, t } from '../../../i18n'
import { sendQuoteTo, sendableDocument } from '../../../data/quote-send'
import { refreshClient } from '../../../data/api-sync'
import { toast } from '../../../lib/toast'
import { cn } from '../../../lib/utils'
import type { ApiQuoteState } from './useApiQuote'
import { formatPhone, toNum } from '../../../api/mappers'

type S = ApiQuoteState & { quote: ApiQuote }

/** Fired on window when a quote's documents or sends change (detail: the quote id). */
export const QUOTE_DOCUMENTS_EVENT = 'quote-documents-changed'
export const QUOTE_SENT_EVENT = 'quote-sent'
const fire = (name: string, quoteId: string) => window.dispatchEvent(new CustomEvent(name, { detail: quoteId }))
function useQuoteEvent(name: string, quoteId: string, fn: () => void) {
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === quoteId && fn()
    window.addEventListener(name, on)
    return () => window.removeEventListener(name, on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, quoteId])
}
/** ApiDocumentsSection calls this after storing a PDF, so the send form offers it. */
export const documentsChanged = (quoteId: string) => fire(QUOTE_DOCUMENTS_EVENT, quoteId)

const when = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00Z' : iso).toLocaleString(locale(), { timeZone: 'America/Toronto', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const day = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00Z' : iso).toLocaleString(locale(), { timeZone: 'America/Toronto', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const CHANNEL_LABEL: Record<MessageChannel, string> = { email: 'Courriel', sms: 'Texto' }
const STATUS_LABEL: Record<MessageStatus, [string, Tone]> = {
  scheduled: ['En attente', 'warn'],
  sent: ['Envoyé', 'info'],
  delivered: ['Livré', 'good'],
  failed: ['Échec', 'critical'],
  received: ['Reçu', 'neutral'],
  cancelled: ['Annulé', 'neutral'],
}


// ── Send ─────────────────────────────────────────────────────────────────────

/** Channels, PDF, « Envoyer », the result of the last send and the sends of this quote. */
export function ApiSendSection({ s }: { s: S }) {
  const { quote } = s
  // The email and number are where the quote goes: read the client again (the cached copy may predate an edit).
  const [, setFresh] = useState(0)
  const client = clientById(quote.client_id)
  const email = client?.email || ''
  const phone = client?.mobile || client?.phone || ''
  const [channels, setChannels] = useState<Record<MessageChannel, boolean>>({ email: !!email, sms: false })
  useEffect(() => {
    let live = true
    refreshClient(quote.client_id).then(
      (c) => {
        if (!live) return
        setFresh((n) => n + 1)
        if (c.email && !email) setChannels((ch) => ({ ...ch, email: true }))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per quote
  }, [quote.client_id])
  // QA #44: channels the client put on « Ne pas déranger » (latest consent withdrawn, a STOP included): turned off and
  // locked here, since the server refuses them (CONSENT_WITHDRAWN).
  const [blocked, setBlocked] = useState<Partial<Record<MessageChannel, boolean>>>({})
  useEffect(() => {
    let live = true
    api.listConsents(quote.client_id).then(
      (data) => {
        if (!live) return
        const off = (ch: MessageChannel) => {
          const c = data.current.find((x) => x.channel === ch && (!x.company_id || x.company_id === quote.company_id))
          return !!c && !c.is_granted
        }
        const b = { email: off('email'), sms: off('sms') }
        setBlocked(b)
        setChannels((ch) => ({ email: ch.email && !b.email, sms: ch.sms && !b.sms }))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [quote.client_id, quote.company_id])
  const [docs, setDocs] = useState<{ status: 'loading' | 'ready' | 'error'; rows: ApiDocument[] }>({ status: 'loading', rows: [] })
  const [docId, setDocId] = useState('')
  const [step, setStep] = useState<null | 'pdf' | 'send'>(null)
  const [result, setResult] = useState<SendQuoteResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [historyKey, setHistoryKey] = useState(0)

  const loadDocs = () => {
    api.listDocuments(quote.id).then(
      (rows) => setDocs({ status: 'ready', rows: rows.filter(sendableDocument) }),
      () => setDocs({ status: 'error', rows: [] }),
    )
  }
  useEffect(loadDocs, [quote.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useQuoteEvent(QUOTE_DOCUMENTS_EVENT, quote.id, loadDocs)

  const chosen = (Object.keys(channels) as MessageChannel[]).filter((c) => channels[c])
  const latest = docs.rows[0]

  const send = async () => {
    if (step) return
    setProblem(null)
    if (!chosen.length) return setProblem(t('Choisissez au moins un canal (courriel ou texto)'))
    if (channels.email && !email) return setProblem(t('Ce client n’a pas d’adresse courriel.'))
    if (channels.sms && !phone) return setProblem(t('Ce client n’a pas de numéro de téléphone.'))
    if (chosen.some((c) => blocked[c])) return setProblem(t('Le client a demandé de ne pas être joint par ce canal (Ne pas déranger).'))
    // QA #3: the server refuses a $0 quote (422 NO_PRICE).
    if (toNum(quote.totals.total) <= 0) return setProblem(t('Cette soumission est à 0,00 $ : ajoutez un prix avant de l’envoyer.'))
    if (quote.first_sent_at) {
      const ok = await confirmAction({ title: t('Renvoyer la soumission?'), body: t('Le client recevra le même lien une autre fois.'), confirmLabel: t('Renvoyer') })
      if (!ok) return
    }
    try {
      const r = await sendQuoteTo(quote.id, chosen, { documentId: docId || latest?.id, onStep: setStep })
      setResult(r)
      const failed = r.messages.filter((m) => m.status === 'failed')
      toast(r.pending ? t('Envoi en attente : le fournisseur n’a pas encore répondu. Ne renvoyez pas la soumission.') : failed.length ? t('Soumission envoyée, mais un canal a échoué') : t('Soumission {no} envoyée', { no: quote.display_number }))
    } catch (e) {
      // 502 SEND_FAILED: nothing went out; the details hold the messages and why each failed.
      if (e instanceof ApiError && e.code === 'SEND_FAILED' && e.details && typeof e.details === 'object' && 'messages' in e.details) setResult(e.details as SendQuoteResult)
      setProblem(errorMessage(e))
    } finally {
      setStep(null)
      setHistoryKey((k) => k + 1)
      fire(QUOTE_SENT_EVENT, quote.id)
      // first_sent_at, status and the follow-ups come from the server.
      void s.run(() => api.getQuote(quote.id))
    }
  }

  const docLabel = (d: ApiDocument) => `${t('PDF client')} · ${when(d.created_at)}${d.include_work_prices ? ` · ${t('avec prix des travaux')}` : ''}`

  return (
    <BuilderSection id="envoyer" title={t('Envoyer au client')}>
      <div className="grid lg:grid-cols-2 gap-5 [&>*]:min-w-0">
        <div className="space-y-4">
          <div>
            <p className="label-caps mb-1.5">{t('Canaux')}</p>
            <div className="flex flex-wrap gap-1.5">
              <ToggleChip active={channels.email} disabled={!!blocked.email} onClick={() => setChannels({ ...channels, email: !channels.email })}>
                <Mail className="w-3.5 h-3.5" />
                {t('Courriel')}
              </ToggleChip>
              <ToggleChip active={channels.sms} disabled={!!blocked.sms} onClick={() => setChannels({ ...channels, sms: !channels.sms })}>
                <MessageSquare className="w-3.5 h-3.5" />
                {t('Texto')}
              </ToggleChip>
            </div>
            {(blocked.email || blocked.sms) && (
              <p role="status" className="mt-2 text-2xs font-semibold text-tone-critical-ink">
                {t('Ne pas déranger : {channels}. Ce canal ne peut pas être utilisé pour ce client.', {
                  channels: [blocked.email && t('Courriel'), blocked.sms && t('Texto')].filter(Boolean).join(', '),
                })}
              </p>
            )}
            <dl className="mt-3 grid grid-cols-[90px_minmax(0,1fr)] gap-y-1.5 text-sm">
              <dt className="text-ink-mute">{t('Courriel')}</dt>
              <dd className={cn('truncate', email ? 'text-ink-secondary' : 'text-tone-critical-ink')}>{email || t('Aucune adresse courriel')}</dd>
              <dt className="text-ink-mute">{t('Texto au')}</dt>
              <dd className={cn('tnum truncate', phone ? 'text-ink-secondary' : 'text-tone-critical-ink')}>{phone || t('Aucun numéro')}</dd>
            </dl>
            {channels.sms && client && !client.consentSms && phone && (
              <p className="mt-2 text-2xs text-ink-mute">{t('Aucun consentement texto enregistré : l’envoi de la soumission est permis (le client l’a demandée), sauf s’il a répondu STOP.')}</p>
            )}
          </div>
          <div>
            <p className="label-caps mb-1.5">{t('PDF envoyé')}</p>
            {docs.status === 'loading' ? (
              <SkeletonRows rows={1} />
            ) : docs.status === 'error' ? (
              <ErrorState onRetry={loadDocs} />
            ) : docs.rows.length ? (
              <Dropdown className="form-input" value={docId || latest?.id} onChange={(e) => setDocId(e.target.value)} aria-label={t('PDF envoyé')}>
                {docs.rows.map((d, i) => (
                  <option key={d.id} value={d.id}>
                    {docLabel(d)}
                    {i === 0 ? ` · ${t('le plus récent')}` : ''}
                  </option>
                ))}
              </Dropdown>
            ) : (
              <p className="text-sm text-ink-mute flex items-start gap-2">
                <FileText className="w-4 h-4 mt-0.5 shrink-0" />
                {t('Aucun PDF client enregistré : il sera créé au moment de l’envoi (sans prix des travaux ni coûtants).')}
              </p>
            )}
          </div>
          <p className="text-2xs text-ink-mute">{t('Le texte vient du modèle « Envoi de soumission » de la compagnie (Paramètres → Modèles de messages), avec le lien qui ouvre la soumission. Chaque ouverture du lien est comptée.')}</p>
          {problem && <Notice tone="critical">{problem}</Notice>}
          <button className="btn btn-md btn-primary w-full" onClick={() => void send()} disabled={!!step}>
            {step ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {step === 'pdf' ? t('Création du PDF…') : step === 'send' ? t('Envoi…') : quote.first_sent_at ? t('Renvoyer') : t('Envoyer')}
          </button>
        </div>
        <div className="space-y-4">
          {result && <SendResult r={result} />}
          <SendHistory quote={quote} reloadKey={historyKey} />
        </div>
      </div>
    </BuilderSection>
  )
}

/** Each message of the last send with its status, and the client's link. */
function SendResult({ r }: { r: SendQuoteResult }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.portal_url)
      toast(t('Lien copié'))
    } catch {
      toast(t('Copie impossible'))
    }
  }
  return (
    <div className={cn('rounded-xl border p-4 space-y-3', r.sent ? 'border-tone-good bg-tone-good-soft/40' : r.pending ? 'border-tone-warn bg-tone-warn-soft/40' : 'border-tone-critical bg-tone-critical-soft/40')}>
      <p className="text-sm font-semibold text-ink flex items-center gap-2">
        {r.sent ? <Check className="w-4 h-4 text-tone-good" /> : r.pending ? <Clock className="w-4 h-4 text-tone-warn-ink" /> : <TriangleAlert className="w-4 h-4 text-tone-critical-ink" />}
        {r.sent ? t('Soumission envoyée') : r.pending ? t('Envoi en attente') : t('Rien n’a été envoyé')}
      </p>
      <ul className="space-y-1.5 text-sm">
        {r.messages.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2">
            {m.channel === 'email' ? <Mail className="w-3.5 h-3.5 text-ink-mute" /> : <MessageSquare className="w-3.5 h-3.5 text-ink-mute" />}
            <span className="text-ink-secondary truncate min-w-0 flex-1">{m.channel === 'sms' ? formatPhone(m.to_address) : m.to_address}</span>
            <StatusBadge status={m.status} />
            {m.failure_reason && <span className="basis-full text-2xs text-tone-critical-ink">{t(m.failure_reason)}</span>}
          </li>
        ))}
      </ul>
      {r.pending && <p className="text-2xs text-ink-mute">{t('Le fournisseur n’a pas répondu à temps : le message est peut-être parti. Un nouvel envoi est refusé pendant 2 minutes.')}</p>}
      <div>
        <p className="label-caps mb-1">{t('Lien du client')}</p>
        <div className="flex items-center gap-2">
          <input className="form-input h-9 text-xs flex-1 min-w-0" value={r.portal_url} readOnly onFocus={(e) => e.target.select()} aria-label={t('Lien du client')} />
          <button className="btn btn-sm btn-secondary" onClick={() => void copy()} aria-label={t('Copier le lien')} title={t('Copier le lien')}>
            <Copy className="w-4 h-4" />
          </button>
          <a className="btn btn-sm btn-secondary" href={r.portal_url} target="_blank" rel="noreferrer noopener" aria-label={t('Ouvrir le lien')} title={t('Ouvrir le lien (compte comme une ouverture si c’est la première depuis 30 s)')}>
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>
    </div>
  )
}

const StatusBadge = ({ status }: { status: MessageStatus }) => <Badge tone={STATUS_LABEL[status][1]}>{t(STATUS_LABEL[status][0])}</Badge>

/** The quote's e-mails and texts (sends and follow-ups), read from the client's thread. */
function SendHistory({ quote, reloadKey }: { quote: ApiQuote; reloadKey: number }) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; rows: ApiConversationMessage[] }>({ status: 'loading', rows: [] })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    ;(async () => {
      const conv = (await api.listConversations({ client_id: quote.client_id, limit: 1 })).items[0]
      if (!conv) return []
      // The quote's messages among the thread's latest 200.
      let cursor: string | undefined
      const rows: ApiConversationMessage[] = []
      for (let i = 0; i < 2; i++) {
        const page = await api.listConversationMessages(conv.id, { cursor, limit: 100 })
        rows.push(...page.items.filter((m) => m.quote_id === quote.id && m.direction === 'outbound'))
        if (!page.next_cursor) break
        cursor = page.next_cursor
      }
      return rows
    })().then(
      (rows) => live && setState({ status: 'ready', rows }),
      () => live && setState({ status: 'error', rows: [] }),
    )
    return () => {
      live = false
    }
  }, [quote.id, quote.client_id, reloadKey, attempt])

  return (
    <div className="rounded-xl border border-hairline p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-ink flex items-center gap-2">
          <Send className="w-4 h-4" />
          {t('Envois de cette soumission')}
        </p>
        <span className="text-2xs text-ink-mute tnum">{state.rows.length}</span>
      </div>
      {quote.first_sent_at && (
        <p className="text-xs text-ink-mute mb-2">
          {t('Première fois le {date}', { date: when(quote.first_sent_at) })}
          {' · '}
          {quote.view_count ? t('Ouverte {n}× · dernière fois le {date}', { n: quote.view_count, date: quote.last_viewed_at ? when(quote.last_viewed_at) : '—' }) : t('Pas encore ouverte par le client')}
        </p>
      )}
      {state.status === 'loading' && <SkeletonRows rows={2} />}
      {state.status === 'error' && <ErrorState onRetry={() => setAttempt((n) => n + 1)} />}
      {state.status === 'ready' && state.rows.length === 0 && <p className="text-xs text-ink-mute">{t('Aucun envoi pour le moment.')}</p>}
      {state.status === 'ready' && state.rows.length > 0 && (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[420px] text-xs">
            <thead>
              <tr className="border-b border-hairline">
                <th className="th pl-0 py-1.5">{t('Date')}</th>
                <th className="th py-1.5">{t('Type')}</th>
                <th className="th py-1.5">{t('Envoyé par')}</th>
                <th className="th py-1.5 pr-0">{t('Statut')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {state.rows.map((m) => (
                <tr key={m.id}>
                  <td className="py-1.5 pr-2 tnum text-ink whitespace-nowrap">{day(m.sent_at ?? m.created_at)}</td>
                  <td className="py-1.5 pr-2 whitespace-nowrap">
                    {t(m.purpose === 'follow_up' ? 'Relance' : 'Soumission')} · {t(CHANNEL_LABEL[m.channel]).toLowerCase()}
                  </td>
                  <td className="py-1.5 pr-2 text-ink-secondary whitespace-nowrap">{m.purpose === 'follow_up' ? t('Automatique') : [m.sender_first_name, m.sender_last_name].filter(Boolean).join(' ') || '—'}</td>
                  <td className="py-1.5" title={m.failure_reason ? t(m.failure_reason) : undefined}>
                    <StatusBadge status={m.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Follow-ups ───────────────────────────────────────────────────────────────

export const STOP_REASON_FR: Record<FollowUpStopReason, string> = {
  signed: 'la soumission est signée',
  accepted_at_office: 'acceptée au bureau',
  refused: 'la soumission est refusée',
  client_replied: 'le client a répondu',
  cancelled_by_user: 'arrêtées à la main',
  quote_deleted: 'soumission supprimée',
}

function stepState(st: ApiQuoteFollowUpStep, next: boolean): [ReactNode, string] {
  const due = st.due_at ? day(st.due_at) : ''
  switch (st.state) {
    case 'sent':
      return [t('Envoyé {date}', { date: day(st.sent_at ?? st.due_at ?? '') }), 'text-tone-good-ink']
    case 'delivered':
      return [t('Livré {date}', { date: day(st.sent_at ?? st.due_at ?? '') }), 'text-tone-good-ink']
    case 'scheduled':
      return [t('Envoi en cours'), 'text-ink-mute']
    case 'failed':
      return [st.failure_reason ? `${t('Échec')} · ${t(st.failure_reason)}` : t('Échec'), 'text-tone-critical-ink']
    case 'cancelled':
      return [st.failure_reason ? `${t('Non envoyé')} · ${t(st.failure_reason)}` : t('Non envoyé'), 'text-ink-mute']
    case 'waiting':
      return [t("J+{d} après l'envoi", { d: st.offset_days }), 'text-ink-mute']
    case 'stopped':
      return [t('Arrêté'), 'text-ink-mute']
    case 'inactive':
      return [t('Désactivé'), 'text-ink-mute']
    case 'missed':
      return [t('Manqué · plus de 3 jours de retard'), 'text-tone-warn-ink']
    case 'planned':
      return next ? [t('Prochain · {date}', { date: due }), 'text-primary-press font-semibold'] : [t('Prévu {date}', { date: due }), 'text-ink-mute']
    default:
      return [st.state, 'text-ink-mute']
  }
}

/** The company's follow-up steps for this quote, what each did or will do, and « Arrêter les relances ». */
export function ApiFollowUpsCard({ s }: { s: S }) {
  const { quote } = s
  const { can } = useAuth()
  const [data, setData] = useState<{ status: 'loading' | 'ready' | 'error'; v?: ApiQuoteFollowUps }>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    let live = true
    api.quoteFollowUps(quote.id).then(
      (v) => live && setData({ status: 'ready', v }),
      () => live && setData((d) => (d.v ? d : { status: 'error' })),
    )
    return () => {
      live = false
    }
    // Re-read when the quote changes (sent, signed, refused…).
  }, [quote.id, quote.status, quote.first_sent_at, quote.follow_ups_stopped_at, attempt])
  useQuoteEvent(QUOTE_SENT_EVENT, quote.id, () => setAttempt((n) => n + 1))

  const v = data.v
  const nextId = v?.steps.filter((x) => x.state === 'planned').sort((a, b) => (a.due_at ?? '').localeCompare(b.due_at ?? ''))[0]?.step_id
  const [label, tone]: [string, Tone] = !v
    ? ['—', 'neutral']
    : v.stopped_at
      ? [v.stop_reason ? t('Arrêtées · {reason}', { reason: t(STOP_REASON_FR[v.stop_reason]) }) : t('Arrêtées'), 'neutral']
      : !v.first_sent_at
        ? [t('En attente de l’envoi'), 'neutral']
        : nextId
          ? [t('Active'), 'info']
          : [t('Terminées'), 'neutral']

  // The only change allowed on one quote: stop its follow-ups for good (the sequence itself is set in Paramètres).
  const stop = async () => {
    const ok = await confirmAction({ title: t('Arrêter les relances?'), body: t('Aucune relance automatique ne sera plus envoyée pour cette soumission.'), confirmLabel: t('Arrêter les relances'), danger: true })
    if (!ok) return
    setStopping(true)
    try {
      setData({ status: 'ready', v: await api.stopQuoteFollowUps(quote.id) })
      toast(t('Relances arrêtées pour {no}', { no: quote.display_number }))
      void s.run(() => api.getQuote(quote.id))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setStopping(false)
    }
  }

  return (
    <div className="rounded-xl border border-hairline p-4">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <p className="text-sm font-semibold text-ink flex items-center gap-2 mr-auto">
          <Workflow className="w-4 h-4" />
          {t('Relance auto')}
        </p>
        {v && (v.steps.length > 0 || v.stopped_at) && <Badge tone={tone}>{label}</Badge>}
        {v && !v.stopped_at && v.first_sent_at && !!nextId && can('quotes.edit') && (
          <button className="btn btn-xs btn-secondary" onClick={() => void stop()} disabled={stopping}>
            {stopping ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
            {t('Arrêter les relances')}
          </button>
        )}
      </div>
      {data.status === 'loading' && <SkeletonRows rows={3} />}
      {data.status === 'error' && <ErrorState onRetry={() => setAttempt((n) => n + 1)} />}
      {v && v.steps.length === 0 && <p className="text-sm text-ink-mute">{t('Aucune relance configurée pour cette compagnie (Paramètres → Relances).')}</p>}
      {v && v.steps.length > 0 && (
        <ol className="space-y-1.5">
          {[...v.steps]
            .sort((a, b) => a.offset_days - b.offset_days || a.channel.localeCompare(b.channel))
            .map((st) => {
              const done = st.state === 'sent' || st.state === 'delivered'
              const next = st.step_id === nextId
              const [text, cls] = stepState(st, next)
              return (
                <li key={st.step_id} className="flex items-center gap-3 text-sm">
                  <span className={cn('w-10 shrink-0 text-center text-2xs font-bold rounded px-1 py-0.5 tnum', done ? 'bg-tone-good-soft text-tone-good-ink' : next ? 'bg-primary-wash text-primary-press' : 'bg-sand text-ink-mute')}>J+{st.offset_days}</span>
                  {st.channel === 'sms' ? <MessageSquare className="w-3.5 h-3.5 text-ink-mute" /> : <Mail className="w-3.5 h-3.5 text-ink-mute" />}
                  <span className={cn('flex-1', done || next ? 'text-ink' : 'text-ink-mute', (st.state === 'inactive' || st.state === 'stopped') && 'line-through')}>{st.channel === 'sms' ? t('Texto de suivi') : t('Courriel de suivi')}</span>
                  <span className={cn('text-xs text-right', cls)}>{text}</span>
                </li>
              )
            })}
        </ol>
      )}
      <p className="text-2xs text-ink-mute mt-2">{t('Les relances partent seules après l’envoi et s’arrêtent quand le client répond, signe ou refuse.')}</p>
    </div>
  )
}
