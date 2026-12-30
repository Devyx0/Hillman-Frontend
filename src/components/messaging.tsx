import { useEffect, useRef, useState } from 'react'
import { BellRing, ChevronDown, Languages, LoaderCircle, Mail, MessageSquare, Repeat, Send, Zap } from 'lucide-react'
import { inLang, langName, t, type Lang } from '../i18n'
import { toast } from '../lib/toast'
import { cn } from '../lib/utils'
import { Drawer, Field, type Icon } from './ui'
import { Dropdown } from './dropdown'
import { API_MODE } from '../api/config'
import * as api from '../api/endpoints'
import { fillTemplate, plainText, scheduledLabel, sendError, useMessageTemplates, type ContactRef, type MergeValues } from '../data/conversations-api'
import { companyUuid, REF } from '../data/api-sync'
import { ME, repById } from '../data/mock'
import type { ApiMessageTemplate, MessagePurpose, Uuid } from '../api/types'
import { ScheduleSend } from './ScheduleSend'

export type MessageKind = 'sms' | 'email' | 'sequence' | 'reminder'

/** Context used to fill message templates. */
export interface MessageCtx {
  name?: string
  first?: string
  rep?: string
  company?: string
  quoteNo?: string
  date?: string
  /** An appointment's day and hour apart, for templates written « le {date} à {heure} » (`date` keeps both, for the built-in ones). */
  day?: string
  time?: string
  /**
   * The client's language (`clientLang(client)`): templates, subjects and AI rewrites are drafted in
   * it, whatever the rep's UI language. Default French.
   */
  lang?: Lang
  /**
   * API mode: the client or lead the text goes to. With it, « Envoyer un texto » really sends the SMS (their thread,
   * POST /conversations/:id/messages); the other kinds have no API yet.
   */
  contact?: ContactRef
  /**
   * API mode: the company the message is sent for (slug or uuid), to read its message templates. When absent it is
   * found from `company` (its name) or the user's only company.
   */
  companyId?: string
  /** The recipient's e-mail: « Courriel » opens the user's own mail app on it (mailto:). */
  email?: string
}

/**
 * Name a draft is signed with: the assigned rep's full name, else the signed-in user's (API mode), else the demo user.
 */
export function signerName(repId?: string | null): string | undefined {
  const r = repId ? repById(repId) : undefined
  if (r?.name && r.name !== '—') return r.name
  if (API_MODE) {
    const me = REF.me?.user
    return me ? `${me.first_name ?? ''} ${me.last_name ?? ''}`.trim() || undefined : undefined
  }
  return ME.name
}

/** The company uuid of a compose context (API mode), to read its templates and consents. */
function companyOf(c: MessageCtx): Uuid | undefined {
  if (c.companyId) return companyUuid(c.companyId) ?? (REF.slugByUuid.has(c.companyId) ? c.companyId : undefined)
  const byName = c.company ? (REF.companies.find((x) => x.name === c.company)?.id ?? REF.me?.memberships.find((m) => m.company_name === c.company)?.company_id) : undefined
  if (byName) return byName
  const ms = REF.me?.memberships ?? []
  return ms.length === 1 ? ms[0].company_id : undefined
}

/** The template a kind opens with: the one made for that purpose, else the first. */
const PREFERRED_PURPOSE: Record<Exclude<MessageKind, 'sequence'>, (c: MessageCtx) => MessagePurpose> = {
  sms: (c) => (c.quoteNo ? 'follow_up' : 'general'),
  reminder: () => 'appointment_reminder',
  email: () => 'quote_delivery',
}

/** Merge-field values of a compose context ({prénom} {représentant} {compagnie} {no} {date}). */
const mergeOf = (c: MessageCtx): MergeValues => ({ prénom: c.first, représentant: c.rep, compagnie: c.company, no: c.quoteNo, date: c.time ? (c.day ?? c.date) : c.date, heure: c.time })

/**
 * SMS consent of a client for a company (GET /clients/:id/consents): true / false once read; undefined while loading,
 * when no client is known or when it could not be read.
 */
function useSmsConsent(clientId: Uuid | undefined, companyId: Uuid | undefined): boolean | undefined {
  const [state, setState] = useState<{ key: string; ok: boolean } | null>(null)
  const key = clientId ? `${clientId}:${companyId ?? ''}` : ''
  useEffect(() => {
    if (!clientId) return
    let live = true
    api.listConsents(clientId).then(
      (r) => live && setState({ key, ok: r.current.some((c) => c.channel === 'sms' && c.is_current && (!companyId || c.company_id === companyId)) }),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [clientId, companyId, key])
  return state && state.key === key && key ? state.ok : undefined
}

/** The SMS contact of a client / lead id (API mode only; undefined otherwise). */
export const smsContact = (ids: { clientId?: string | null; leadId?: string | null }): ContactRef | undefined =>
  !API_MODE ? undefined : ids.clientId ? { client_id: ids.clientId } : ids.leadId ? { lead_id: ids.leadId } : undefined

/** Language a draft is written in: the client's, French by default. */
const draftLang = (c: MessageCtx): Lang => c.lang ?? 'fr'

/** Mockup: `$d`. */
export const MESSAGE_KINDS: Record<MessageKind, { label: string; icon: Icon; hint: string }> = {
  sms: { label: 'Envoyer un texto', icon: MessageSquare, hint: 'Envoyé depuis le numéro de la compagnie' },
  email: { label: 'Envoyer un courriel', icon: Mail, hint: 'Avec la soumission en pièce jointe' },
  sequence: { label: 'Démarrer la relance automatique', icon: Repeat, hint: 'Courriel et texto à J+6, J+12 et J+20' },
  reminder: { label: 'Rappel de rendez-vous', icon: BellRing, hint: 'Texto la veille du rendez-vous' },
}

const signature = (c: MessageCtx) => [c.rep, c.company].filter(Boolean).join('\n')

/** Template variables (call-time only: `date` default goes through `t()`, so call inside `inLang`). */
const vars = (c: MessageCtx) => ({
  first: c.first ?? '',
  rep: c.rep ?? '',
  company: c.company ?? '',
  quoteNo: c.quoteNo ?? '',
  date: c.date ?? t('demain à 10 h'),
  signature: signature(c),
})

/**
 * Demo mode only (API mode reads the company's templates). Mockup: `fd`. `name` is shown in the rep's UI language; `text` and `subject` are drafts, written in
 * the client's language (`ctx.lang`) — use `draftText()` / `draftSubject()`.
 */
export const TEMPLATES: { id: string; name: string; kinds: MessageKind[]; text: (c: MessageCtx) => string; subject?: (c: MessageCtx) => string }[] = [
  { id: 'suivi-sms', name: 'Suivi de soumission', kinds: ['sms'], text: (c) => t("Bonjour {first}, c'est {rep} de {company}. Avez-vous bien reçu la soumission {quoteNo}? Je reste disponible pour vos questions.", vars(c)) },
  { id: 'dispo-sms', name: 'Proposer une visite', kinds: ['sms'], text: (c) => t('Bonjour {first}, je peux passer revoir les travaux avec vous cette semaine. Est-ce que mardi ou jeudi vous conviendrait? {rep}, {company}', vars(c)) },
  { id: 'envoi-email', name: 'Envoi de soumission', kinds: ['email'], subject: (c) => (c.quoteNo ? t('Soumission {quoteNo} — {company}', vars(c)) : t('Votre soumission — {company}', vars(c))), text: (c) => t("Bonjour {first},\n\nVoici votre soumission {quoteNo}. Vous pouvez la consulter et l'accepter en ligne avec le lien ci-dessous.\n\nMerci,\n{signature}", vars(c)) },
  { id: 'suivi-email', name: 'Suivi de soumission (courriel J+6, J+12, J+20)', kinds: ['email'], subject: (c) => (c.quoteNo ? t('Suivi de votre soumission {quoteNo}', vars(c)) : t('Suivi de votre soumission')), text: (c) => t("Bonjour {first},\n\nNous sommes très heureux de l'intérêt que vous avez porté à notre entreprise. Nous faisons un suivi sur votre dossier et aimerions savoir si vous avez des questions ou des commentaires sur la soumission {quoteNo}.\n\nPour accepter la soumission, utilisez simplement le lien ci-dessous.\n\n{signature}", vars(c)) },
  { id: 'rappel-rdv', name: 'Rappel de rendez-vous', kinds: ['reminder'], text: (c) => t('Rappel : {rep} de {company} sera chez vous {date}. Répondez C pour confirmer ou R pour reporter.', vars(c)) },
]

/** A template's message, in the client's language. */
export const draftText = (tpl: (typeof TEMPLATES)[number] | undefined, c: MessageCtx) => (tpl ? inLang(draftLang(c), () => tpl.text(c)) : '')
/** A template's email subject, in the client's language. */
export const draftSubject = (tpl: (typeof TEMPLATES)[number] | undefined, c: MessageCtx) => (tpl?.subject ? inLang(draftLang(c), () => tpl.subject!(c)) : '')

/** Matches the default sequence in `FOLLOW_UP_SEQUENCES` (client decision: J+6, J+12, J+20 by email and text). */
const SEQUENCE_STEPS: { d: string; icon: Icon; t: string; s: string }[] = [
  { d: 'J+6', icon: Mail, t: 'Courriel et texto de suivi', s: 'Modèles « Suivi de soumission », avec le lien pour accepter' },
  { d: 'J+12', icon: Mail, t: 'Courriel et texto de suivi', s: 'Modèles « Suivi de soumission », avec le lien pour accepter' },
  { d: 'J+20', icon: MessageSquare, t: 'Dernier courriel et texto de suivi', s: 'Modèles « Suivi de soumission », avec le lien pour accepter' },
]

/** Compose drawer for texto / courriel / relance / rappel (mockup: `Pi`). */
export function ComposeDrawer({ kind, ctx, onClose }: { kind: MessageKind | null; ctx: MessageCtx; onClose: () => void }) {
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  const [templateId, setTemplateId] = useState('')
  const lang = draftLang(ctx)
  const [sending, setSending] = useState(false)
  const meta = kind ? MESSAGE_KINDS[kind] : null
  /** Texto and rappel go out as an SMS. */
  const smsKind = kind === 'sms' || kind === 'reminder'
  /** A real SMS (API mode, contact known). */
  const realSms = smsKind && !!ctx.contact
  /** API mode with no client or lead to text: nothing can be sent. */
  const noContact = API_MODE && smsKind && !ctx.contact
  const useApiTemplates = API_MODE && !!kind && kind !== 'sequence'
  const coUuid = API_MODE && kind ? companyOf(ctx) : undefined
  const apiTemplates = useMessageTemplates(coUuid, kind === 'email' ? 'email' : 'sms', useApiTemplates)
  const clientId = ctx.contact && 'client_id' in ctx.contact ? ctx.contact.client_id : undefined
  const consent = useSmsConsent(API_MODE && smsKind ? clientId : undefined, coUuid)
  /** API mode: pick the default template once the list for this opening has arrived. */
  const pickDefault = useRef(false)

  const sendSms = async (scheduledFor?: string) => {
    if (!ctx.contact || !text.trim() || sending) return
    setSending(true)
    try {
      const conv = await api.openConversation(ctx.contact)
      const m = await api.sendConversationSms(conv.id, text.trim(), scheduledFor)
      toast(scheduledFor ? t('Texto programmé · {when}', { when: scheduledLabel(scheduledFor) }) : m.status === 'failed' ? t('Le fournisseur de textos a refusé le message') : m.status === 'scheduled' ? t('Envoi en attente : le fournisseur n’a pas encore répondu. Ne renvoyez pas le message.') : t('Texto envoyé'))
      close()
    } catch (e) {
      toast(sendError(e))
    } finally {
      setSending(false)
    }
  }
  const templates = TEMPLATES.filter((t) => kind && t.kinds.includes(kind))
  /** Merge fields left in the text or subject (« {date} »). */
  const unfilled = kind === 'sequence' ? [] : [...new Set(`${subject} ${text}`.match(/\{[\p{Ll}_]+\}/gu) ?? [])]
  const applyApi = (tpl: ApiMessageTemplate) => {
    const v = mergeOf(ctx)
    setTemplateId(tpl.id)
    setText(fillTemplate(plainText(tpl.body), v))
    setSubject(tpl.subject ? fillTemplate(plainText(tpl.subject), v) : '')
  }

  useEffect(() => {
    if (!kind || kind === 'sequence') return
    if (API_MODE) {
      setTemplateId('')
      setText('')
      setSubject('')
      pickDefault.current = true
      return
    }
    const first = TEMPLATES.find((t) => t.kinds.includes(kind))
    setTemplateId(first?.id ?? '')
    setText(draftText(first, ctx))
    setSubject(draftSubject(first, ctx))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  useEffect(() => {
    const items = apiTemplates.items
    if (!API_MODE || !kind || kind === 'sequence' || !items || !pickDefault.current) return
    pickDefault.current = false
    const purpose = PREFERRED_PURPOSE[kind](ctx)
    // QA #52: start with a template every field of which can be filled here (an appointment with no quote can't fill
    // {no}); when none can, the box starts empty and the templates stay in the menu.
    const v = mergeOf(ctx)
    const fills = (x: ApiMessageTemplate) => !/\{[\p{Ll}_]+\}/u.test(fillTemplate(plainText(`${x.subject ?? ''} ${x.body}`), v))
    const ordered = [...items.filter((x) => x.purpose === purpose), ...items.filter((x) => x.purpose !== purpose)]
    const first = ordered.find(fills)
    if (first) applyApi(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiTemplates.items, kind])

  const close = () => {
    setText('')
    setSubject('')
    onClose()
  }

  return (
    <Drawer
      open={!!kind}
      onClose={close}
      title={
        meta ? (
          <span className="flex items-center gap-2">
            <meta.icon className="w-4 h-4" />
            {t(meta.label)}
          </span>
        ) : (
          ''
        )
      }
    >
      {kind && meta && (
        <div className="p-5 space-y-5">
          <p className="text-sm text-ink-mute">
            {t(meta.hint)}
            {ctx.name ? (
              <>
                {' · '}
                <span className="text-ink font-semibold">{ctx.name}</span>
              </>
            ) : null}
          </p>
          <p className="-mt-3 flex items-center gap-1.5 text-2xs text-ink-mute" data-client-lang={lang}>
            <Languages className="w-3.5 h-3.5" />
            {t('Langue du client : {lang}', { lang: langName(lang) })}
          </p>
          {kind === 'sequence' ? (
            <div className="rounded-lg border border-hairline divide-y divide-hairline">
              {SEQUENCE_STEPS.map((s) => (
                <div key={s.d} className="flex items-start gap-3 p-3">
                  <span className="tnum text-xs font-semibold text-primary-press bg-primary-wash rounded-md px-2 py-1 shrink-0">{t(s.d)}</span>
                  <s.icon className="w-4 h-4 text-ink-mute mt-1 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{t(s.t)}</span>
                    <span className="block text-xs text-ink-mute">{t(s.s)}</span>
                  </span>
                </div>
              ))}
              <p className="p-3 text-xs text-ink-mute">{t("La relance s'arrête dès que le client répond, signe ou que le statut change.")}</p>
            </div>
          ) : (
            <>
              <div className="flex items-end gap-2 flex-wrap">
                <Field label={t('Modèle')} className="flex-1 min-w-[12rem]">
                  {useApiTemplates ? (
                    <Dropdown
                      value={templateId}
                      onChange={(e) => {
                        const tpl = apiTemplates.items?.find((x) => x.id === e.target.value)
                        if (tpl) applyApi(tpl)
                      }}
                      disabled={!apiTemplates.items?.length}
                      placeholder={
                        apiTemplates.items === undefined
                          ? t('Chargement…')
                          : apiTemplates.items.length === 0
                            ? (apiTemplates.error ?? (kind === 'email' ? t('Aucun modèle de courriel. Ajoutez-en dans Paramètres › Modèles de messages.') : t('Aucun modèle de texto. Ajoutez-en dans Paramètres › Modèles de messages.')))
                            : t('Choisir un modèle')
                      }
                      className="form-input"
                    >
                      {(apiTemplates.items ?? []).map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </option>
                      ))}
                    </Dropdown>
                  ) : (
                    <Dropdown
                      value={templateId}
                      onChange={(e) => {
                        setTemplateId(e.target.value)
                        const tpl = TEMPLATES.find((x) => x.id === e.target.value)
                        if (tpl) {
                          setText(draftText(tpl, ctx))
                          setSubject(draftSubject(tpl, ctx))
                        }
                      }}
                      className="form-input"
                    >
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {t(tpl.name)}
                        </option>
                      ))}
                    </Dropdown>
                  )}
                </Field>
              </div>
              {kind === 'email' && (
                <Field label={t('Objet')}>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} className="form-input" lang={lang === 'en' ? 'en-CA' : 'fr-CA'} />
                </Field>
              )}
              <Field label={t('Message')}>
                <div className="relative">
                  <textarea value={text} onChange={(e) => setText(e.target.value)} lang={lang === 'en' ? 'en-CA' : 'fr-CA'} rows={kind === 'email' ? 10 : 5} className="form-input h-auto py-2.5 leading-relaxed" />
                </div>
              </Field>
              {kind !== 'email' &&
                (API_MODE ? (
                  <p className="text-2xs text-ink-mute tnum">
                    {realSms ? t('{n} / 1600 caractères · envoyé du numéro de la compagnie', { n: text.length }) : t('{n} caractères', { n: text.length })}
                    {consent === true && ` · ${t('consentement texto ✓')}`}
                    {consent === false && <span className="text-tone-critical-ink font-semibold">{` · ${t('aucun consentement texto')}`}</span>}
                  </p>
                ) : (
                  <p className="text-2xs text-ink-mute tnum">{t('{n} caractères · consentement texto ✓', { n: text.length })}</p>
                ))}
              {noContact && <p className="text-2xs text-tone-critical-ink">{t('Aucun client ou lead lié : ouvrez sa fiche pour lui envoyer un texto.')}</p>}
            </>
          )}
          {/* QA #19: a merge field the template could not fill ({date} with no appointment…) blocks sending. */}
          {unfilled.length > 0 && (
            <p role="alert" className="text-2xs font-semibold text-tone-critical-ink">
              {t('Remplacez {fields} dans le message avant de l’envoyer.', { fields: unfilled.join(', ') })}
            </p>
          )}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
            {/* A real text can be programmed (scheduled_for); the demo keeps its fake one. */}
            {realSms ? (
              <ScheduleSend size="sm" label disabled={sending || !text.trim() || text.length > 1600 || unfilled.length > 0} onSchedule={(iso) => sendSms(iso)} />
            ) : !API_MODE ? (
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  toast(t('Programmé pour demain 8 h 30'))
                  close()
                }}
              >
                {t('Programmer')}
              </button>
            ) : (
              <span />
            )}
            <button
              className="btn btn-sm btn-primary"
              disabled={sending || noContact || unfilled.length > 0 || (realSms && (!text.trim() || text.length > 1600))}
              title={noContact ? t('Aucun client ou lead lié : ouvrez sa fiche pour lui envoyer un texto.') : undefined}
              onClick={() => {
                if (realSms) return void sendSms()
                toast(kind === 'sequence' ? t('Relance automatique démarrée') : t('Envoyé'))
                close()
              }}
            >
              {sending ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {kind === 'sequence' ? t('Démarrer') : t('Envoyer')}
            </button>
          </div>
        </div>
      )}
    </Drawer>
  )
}

/** "Actions" dropdown that opens the compose drawer (mockup: `A3`). */
export function ActionsMenu({ ctx, kinds = ['sms', 'email'], label, variant = 'secondary', className }: { ctx: MessageCtx; kinds?: MessageKind[]; label?: string; variant?: 'primary' | 'quiet' | 'secondary'; className?: string }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<MessageKind | null>(null)
  return (
    <div className={cn('relative', className)}>
      <button onClick={() => setOpen((o) => !o)} className={cn('btn btn-sm', variant === 'primary' ? 'btn-primary' : variant === 'quiet' ? 'btn-quiet' : 'btn-secondary')}>
        <Zap className="w-4 h-4" />
        {label ?? t('Actions')}
        <ChevronDown className="w-3.5 h-3.5 opacity-70" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1.5 z-50 w-72 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in">
            {kinds.map((k) => {
              const m = MESSAGE_KINDS[k]
              return (
                <button
                  key={k}
                  // E-mail goes through the user's own mail app (free, outside the app).
                  disabled={k === 'email' && !ctx.email}
                  onClick={() => {
                    setOpen(false)
                    if (k === 'email') window.location.href = `mailto:${ctx.email}`
                    else setKind(k)
                  }}
                  className="w-full flex items-start gap-2.5 px-3 py-2 text-left hover:bg-sand disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <m.icon className="w-4 h-4 text-ink-mute mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{t(m.label)}</span>
                    <span className="block text-2xs text-ink-mute">{t(m.hint)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </>
      )}
      <ComposeDrawer kind={kind} ctx={ctx} onClose={() => setKind(null)} />
    </div>
  )
}

/** Single button that opens the compose drawer for one kind (mockup: `Fa`). */
export function MessageButton({ kind, ctx, className, label, size = 'sm', variant = 'secondary' }: { kind: MessageKind; ctx: MessageCtx; className?: string; label?: string; size?: 'xs' | 'sm'; variant?: string }) {
  const [open, setOpen] = useState<MessageKind | null>(null)
  const m = MESSAGE_KINDS[kind]
  return (
    <>
      <button onClick={() => setOpen(kind)} className={cn('btn', size === 'xs' ? 'btn-xs' : 'btn-sm', `btn-${variant}`, className)}>
        <m.icon className="w-3.5 h-3.5" />
        {label ?? t(m.label)}
      </button>
      <ComposeDrawer kind={open} ctx={ctx} onClose={() => setOpen(null)} />
    </>
  )
}
