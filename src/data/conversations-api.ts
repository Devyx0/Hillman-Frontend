/**
 * SMS conversations with the backend (GET/POST /conversations…): a thread per client or lead, by SMS both ways, plus the
 * quote e-mails sent to the client (no-reply, so e-mail is never inbound). Nothing here is cached: a thread is read when
 * it is shown and re-read every 20 s while the tab is visible (inbound SMS arrive through Twilio's webhook).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '../api/endpoints'
import { ApiError, errorMessage } from '../api/http'
import type { ApiConversation, ApiConversationMessage, ApiMessageTemplate, MessageChannel, Uuid } from '../api/types'
import type { ChatMessage, EmailView } from '../components/record'
import { getLang, locale, t } from '../i18n'
import { formatHour } from '../lib/utils'
import { phoneOrText } from '../api/mappers'

/** Reasons the server gives for a text not sent for lack of consent (QA #88: retrying would be refused again). */
const CONSENT_REASONS = new Set(['Consentement retiré', 'Aucun consentement'])

export type ContactRef = { client_id: Uuid } | { lead_id: Uuid }

/** How often an open thread and the inbox are re-read. */
export const POLL_MS = 20_000

/** The contact's name as the inbox shows it (organization, else first + last name). */
export const conversationName = (c: Pick<ApiConversation, 'organization_name' | 'first_name' | 'last_name'>) =>
  phoneOrText(c.organization_name || [c.first_name, c.last_name].filter(Boolean).join(' ')) || t('Contact sans nom')

/** "14 h 05" today, "hier · 14 h 05", "3 déc. · 14 h 05" otherwise. */
export function messageTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const time = formatHour(d.getHours() + d.getMinutes() / 60)
  const today = new Date()
  const yesterday = new Date(today.getTime() - 864e5)
  if (d.toDateString() === today.toDateString()) return time
  if (d.toDateString() === yesterday.toDateString()) return `${getLang() === 'en' ? 'Yesterday' : 'Hier'} · ${time}`
  const sameYear = d.getFullYear() === today.getFullYear()
  return `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} · ${time}`
}

/** Short label for the inbox list: the time today, else the date. */
export function listTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (d.toDateString() === new Date().toDateString()) return formatHour(d.getHours() + d.getMinutes() / 60)
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

/**
 * A stored body as plain text. Quote e-mails are stored as HTML (line breaks, paragraphs, the link): breaks become
 * new lines and a link « label » becomes « label : url ». Nothing is ever rendered as HTML.
 */
export function plainText(body: string | null | undefined): string {
  if (!body) return ''
  if (!/<[a-z!/][^>]*>/i.test(body)) return body
  return body
    .replace(/<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, '').trim()
      return text && text !== href ? `${text} : ${href}` : href
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(p|div|li|h[1-6])(\s[^>]*)?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e] ?? e)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ANCHOR = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
const tagless = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e] ?? e).replace(/\s+/g, ' ').trim()

/**
 * A stored e-mail split for display: the legal footer (sender identity and unsubscribe link, the small last paragraph
 * the backend appends) apart, the web links as buttons (« Voir la soumission »), the rest as plain text.
 */
export function emailView(subject: string | null | undefined, body: string | null | undefined): EmailView {
  let html = body ?? ''
  if (!/<[a-z!/][^>]*>/i.test(html)) return { subject: subject || undefined, body: html.trim(), links: [] }
  html = html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
  let footer: string | undefined
  const foot = [...html.matchAll(/<p[^>]*font-size:\s*12px[^>]*>[\s\S]*?<\/p>/gi)].pop()
  if (foot) {
    footer = plainText(foot[0].replace(ANCHOR, (_, _h: string, label: string) => tagless(label))).replace(/\s*\n\s*/g, ' · ')
    html = html.slice(0, foot.index) + html.slice(foot.index! + foot[0].length)
  }
  const links: EmailView['links'] = []
  for (const [, url, label] of html.matchAll(ANCHOR)) {
    if (/^https?:/i.test(url) && !links.some((l) => l.url === url)) links.push({ url, label: tagless(label) && tagless(label) !== url ? tagless(label) : t('Ouvrir le lien') })
  }
  // A paragraph that is only a link becomes its button; a link inside a sentence keeps its words.
  html = html.replace(/<(p|div)[^>]*>\s*<a\s[^>]*>[\s\S]*?<\/a>\s*<\/\1>/gi, '').replace(ANCHOR, (_, _h: string, label: string) => tagless(label))
  return { subject: subject || undefined, body: plainText(html), links, footer }
}

const senderName = (m: ApiConversationMessage) => [m.sender_first_name, m.sender_last_name].filter(Boolean).join(' ')

/** « demain 8 h 30 », « lun. 22 déc. 14 h 00 »: when a programmed text goes out. */
export function scheduledLabel(iso: string) {
  const d = new Date(iso)
  const day = new Date(d)
  day.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = Math.round((day.getTime() - today.getTime()) / 864e5)
  const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  if (diff === 0) return t("aujourd'hui {time}", { time })
  if (diff === 1) return t('demain {time}', { time })
  return `${d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`
}

/** A message as the shared bubbles show it (components/record). */
export function toChatMessage(m: ApiConversationMessage): ChatMessage {
  const out = m.direction === 'outbound'
  const by =
    m.purpose === 'follow_up' ? 'Automatisation · Relance de la soumission' : m.purpose === 'appointment_reminder' ? 'Automatisation · Rappel de rendez-vous' : senderName(m) || (out ? t('Système') : undefined)
  const body = plainText(m.body)
  const email = m.channel === 'email' ? emailView(m.subject, m.body) : undefined
  return {
    email,
    id: m.id,
    dir: out ? 'out' : 'in',
    channel: m.channel,
    at: messageTime(m.sent_at ?? m.created_at),
    by,
    text: m.channel === 'email' && m.subject ? `${m.subject}\n\n${body}` : body,
    // « Envoyé » until the provider reports delivery (status callback), « Livré » once it does.
    // A text programmed for later (scheduled_for still ahead): « Programmé · when »; otherwise scheduled = being sent.
    state: m.status === 'scheduled' && m.scheduled_for && Date.parse(m.scheduled_for) > Date.now() - 60_000 ? 'scheduled' : m.status === 'scheduled' ? 'sending' : m.status === 'failed' || m.status === 'cancelled' ? 'failed' : out && m.status === 'sent' ? 'sent' : undefined,
    scheduledLabel: m.scheduled_for ? scheduledLabel(m.scheduled_for) : undefined,
    // QA #77: the server writes its reasons in French; known ones follow the screen language (provider texts stay as sent).
    noRetry: !!m.failure_reason && CONSENT_REASONS.has(m.failure_reason),
    error: m.status === 'cancelled' ? (m.failure_reason ? `${t('Annulé')} · ${t(m.failure_reason)}` : t('Annulé')) : m.failure_reason ? t(m.failure_reason) : undefined,
  }
}

/** Newest first, no duplicates (a page re-read replaces the copies it holds). */
export function mergeMessages(a: ApiConversationMessage[], b: ApiConversationMessage[]): ApiConversationMessage[] {
  const byId = new Map<string, ApiConversationMessage>()
  for (const m of [...a, ...b]) byId.set(m.id, m)
  return [...byId.values()].sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : x.id < y.id ? 1 : -1))
}

/** UI message for a failed send (the API's French messages, translated when the dictionaries know them). */
export function sendError(e: unknown): string {
  if (e instanceof ApiError && e.code === 'NO_CONSENT') return t('Aucun consentement aux textos pour ce contact : enregistrez-le dans sa fiche avant d’envoyer.')
  if (e instanceof ApiError && e.code === 'CONSENT_WITHDRAWN') return t('Ce contact a retiré son consentement aux textos (STOP).')
  return errorMessage(e)
}

/** Runs `fn` every POLL_MS while the page is visible (and once when it becomes visible again). */
export function usePoll(fn: () => void, enabled = true) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!enabled) return
    const tick = () => document.visibilityState === 'visible' && ref.current()
    const id = window.setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [enabled])
}

export interface ThreadState {
  /** undefined while loading; null when the contact has no thread yet (it is created on the first SMS). */
  conversation: ApiConversation | null | undefined
  /** Newest first. */
  messages: ApiConversationMessage[]
  hasOlder: boolean
  loading: boolean
  error: string | null
  sending: boolean
  reload: () => void
  loadOlder: () => void
  /** Sends an SMS (opens the thread first when needed), or programs it for `scheduledFor` (ISO). Throws on refusal: show sendError(e). */
  send: (body: string, scheduledFor?: string) => Promise<ApiConversationMessage>
  /** Cancels a programmed SMS that has not left yet. */
  cancel: (messageId: string) => Promise<void>
}

/**
 * One thread, by its id (inbox) or by its contact (client / lead file). The thread is marked read when it is shown.
 */
export function useThread(target: { id: Uuid } | { contact: ContactRef } | null): ThreadState {
  const key = !target ? '' : 'id' in target ? target.id : JSON.stringify(target.contact)
  const [conversation, setConversation] = useState<ApiConversation | null | undefined>(undefined)
  const [messages, setMessages] = useState<ApiConversationMessage[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** The first page of messages is in (or the contact has no thread). */
  const [ready, setReady] = useState(false)
  const live = useRef(key)
  live.current = key

  const load = useCallback(
    async (quiet: boolean) => {
      if (!target) return
      const mine = key
      try {
        if (!quiet) setError(null)
        const conv = 'id' in target ? await api.getConversation(target.id) : ((await api.listConversations({ ...target.contact, limit: 1 })).items[0] ?? null)
        if (live.current !== mine) return
        setConversation(conv)
        if (!conv) {
          setMessages([])
          setCursor(null)
          setReady(true)
          return
        }
        const page = await api.listConversationMessages(conv.id, { limit: 50 })
        if (live.current !== mine) return
        setMessages((prev) => (quiet ? mergeMessages(prev, page.items) : page.items))
        if (!quiet) setCursor(page.next_cursor)
        setReady(true)
        if (conv.unread_count > 0) {
          void api.markConversationRead(conv.id).catch(() => undefined)
          setConversation({ ...conv, unread_count: 0 })
        }
      } catch (e) {
        if (live.current === mine && !quiet) setError(errorMessage(e))
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )

  useEffect(() => {
    setConversation(undefined)
    setMessages([])
    setCursor(null)
    setReady(false)
    void load(false)
  }, [load])
  usePoll(() => void load(true), !!target && conversation !== undefined)

  const loadOlder = useCallback(async () => {
    if (!conversation || !cursor) return
    try {
      const page = await api.listConversationMessages(conversation.id, { cursor, limit: 50 })
      setMessages((prev) => mergeMessages(prev, page.items))
      setCursor(page.next_cursor)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [conversation, cursor])

  const send = useCallback(
    async (body: string, scheduledFor?: string) => {
      if (!target) throw new Error('Aucun contact.')
      setSending(true)
      try {
        let conv = conversation
        if (!conv) {
          if ('id' in target) throw new Error('Conversation introuvable.')
          conv = await api.openConversation(target.contact)
          setConversation(conv)
        }
        const m = await api.sendConversationSms(conv.id, body, scheduledFor)
        setMessages((prev) => mergeMessages(prev, [m]))
        return m
      } finally {
        setSending(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversation, key],
  )

  const cancel = useCallback(
    async (messageId: string) => {
      if (!conversation) return
      const m = await api.cancelScheduledSms(conversation.id, messageId)
      setMessages((prev) => mergeMessages(prev, [m]))
    },
    [conversation],
  )

  return { conversation, messages, hasOlder: !!cursor, loading: !ready && !error, error, sending, reload: () => void load(false), loadOlder: () => void loadOlder(), send, cancel }
}

// ── Message templates (GET /companies/:id/message-templates) ─────────────────

/** Values of the template merge fields ({prénom} {représentant} {compagnie} {no} {date}); unknown ones stay as typed. */
export interface MergeValues {
  prénom?: string
  représentant?: string
  compagnie?: string
  no?: string
  date?: string
  heure?: string
}

/**
 * A template's text with the known merge fields filled, as the backend fills them: a field with no value stays visible
 * (« {no} ») so the rep sees what is missing; a contact with no first name drops {prénom} and the space before it.
 */
export function fillTemplate(text: string, v: MergeValues): string {
  const src = v.prénom ? text : text.replace(/[ \t]*\{prénom\}/g, '')
  return src.replace(/\{([\p{Ll}_]+)\}/gu, (whole, name: string) => {
    const value = v[name as keyof MergeValues]
    return value ? value : whole
  })
}

/**
 * The active templates of a company (its own and the shared ones) for one channel. `items` is undefined while loading;
 * an empty list when the company has none or is unknown.
 */
export function useMessageTemplates(companyId: Uuid | undefined, channel: MessageChannel, enabled = true) {
  const [items, setItems] = useState<ApiMessageTemplate[] | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) {
      setItems(undefined)
      return
    }
    setError(null)
    if (!companyId) {
      setItems([])
      return
    }
    let live = true
    setItems(undefined)
    api.listMessageTemplates(companyId, { channel }).then(
      (rows) => live && setItems(rows.filter((r) => r.is_active && r.channel === channel)),
      (e) => {
        if (!live) return
        setItems([])
        setError(errorMessage(e))
      },
    )
    return () => {
      live = false
    }
  }, [companyId, channel, enabled])
  return { items, error }
}

// ── Unread badge (GET /conversations?unread=true) ────────────────────────────

/** How often the sidebar's unread count is re-read (besides on each route change). */
const UNREAD_POLL_MS = 60_000
const unread = { key: '', value: 0, at: 0, inflight: null as Promise<void> | null, subs: new Set<() => void>() }

function refreshUnread(company: Uuid | undefined, force = false) {
  const key = company ?? 'all'
  if (unread.inflight && unread.key === key) return
  if (!force && unread.key === key && Date.now() - unread.at < 5_000) return
  if (unread.key !== key) unread.value = 0
  unread.key = key
  const p: Promise<void> = api
    .listConversations({ company, unread: true, limit: 200 })
    .then(
      (page) => {
        if (unread.key !== key) return
        unread.value = page.items.reduce((n, c) => n + (c.unread_count || 0), 0)
        unread.at = Date.now()
        unread.subs.forEach((f) => f())
      },
      () => undefined,
    )
    .finally(() => {
      if (unread.inflight === p) unread.inflight = null
    })
  unread.inflight = p
}

/**
 * Unread inbound messages across the threads the user may see (one company, or all): re-read when `tick` changes
 * (the route) and every 60 s while the page is visible. `enabled` false: always 0, nothing fetched.
 */
export function useUnreadConversations(company: Uuid | undefined, tick: unknown, enabled: boolean): number {
  const [, rerender] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const f = () => rerender((n) => n + 1)
    unread.subs.add(f)
    return () => {
      unread.subs.delete(f)
    }
  }, [enabled])
  useEffect(() => {
    if (enabled) refreshUnread(company)
  }, [company, tick, enabled])
  useEffect(() => {
    if (!enabled) return
    const run = () => document.visibilityState === 'visible' && refreshUnread(company, true)
    const id = window.setInterval(run, UNREAD_POLL_MS)
    return () => window.clearInterval(id)
  }, [company, enabled])
  return enabled && unread.key === (company ?? 'all') ? unread.value : 0
}
