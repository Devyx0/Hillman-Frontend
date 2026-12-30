/**
 * An SMS thread with the backend (data/conversations-api): the messages, oldest at the top, and an SMS composer.
 * Used by the inbox (Conversations) and the client / lead files. Threads are SMS only; quote e-mails show in them.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Languages, LoaderCircle, MessageSquare, Send } from 'lucide-react'
import { MessageBubble, type ChatMessage } from './record'
import { ScheduleSend } from './ScheduleSend'
import { ErrorState, Notice } from './states'
import { Empty } from './ui'
import { fillTemplate, plainText, scheduledLabel, sendError, toChatMessage, useMessageTemplates, useThread, type ContactRef, type ThreadState } from '../data/conversations-api'
import { companyUuid, REF } from '../data/api-sync'
import { signerName } from './messaging'
import type { CompanyId, Thread } from '../data/mock'
import { companyById } from '../data/mock'
import { langName, t, type Lang } from '../i18n'
import { toast } from '../lib/toast'
import { cn } from '../lib/utils'

const MAX_SMS = 1600

/** The messages of a thread (scrolls to the newest) and, unless `readOnly`, the SMS composer. */
export function ApiThreadView({ state, name, company, lang = 'fr', className, readOnly, noPhone }: { state: ThreadState; name: string; company?: CompanyId; lang?: Lang; className?: string; readOnly?: boolean; noPhone?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  // A programmed text can be cancelled until it leaves (not in a read-only thread).
  const chat = useMemo(
    () =>
      [...state.messages].reverse().map((x) => {
        const m = toChatMessage(x)
        if (m.state === 'scheduled' && !readOnly)
          m.cancel = () =>
            void state.cancel(x.id).then(
              () => toast(t('Texto programmé annulé')),
              (e) => toast(sendError(e)),
            )
        return m
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.messages, readOnly],
  )
  // MessageBubble only reads the contact's name from the thread.
  const thread = { id: state.conversation?.id ?? 'new', name, company: company ?? 'toit', channel: 'sms', unread: 0, last: '', at: '', assigned: '', messages: [] } as Thread
  const newest = state.messages[0]?.id
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [newest, state.conversation?.id])

  const retry = (m: ChatMessage) => {
    const original = state.messages.find((x) => x.id === m.id)
    if (original?.body) void state.send(original.body).catch((e) => toast(sendError(e)))
  }

  return (
    <div className={cn('flex flex-col min-h-0', className)}>
      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto bg-sand/60 px-3 md:px-5 py-5 space-y-4">
        {state.error ? (
          <ErrorState onRetry={state.reload}>{state.error}</ErrorState>
        ) : state.loading ? (
          <div className="flex justify-center py-10 text-ink-mute">
            <LoaderCircle className="w-5 h-5 animate-spin" />
          </div>
        ) : chat.length === 0 ? (
          <Empty icon={MessageSquare} title={t('Aucun message')}>
            {readOnly ? t('Les textos et les courriels de soumission avec ce contact apparaîtront ici.') : t('Écrivez le premier texto ci-dessous.')}
          </Empty>
        ) : (
          <>
            {state.hasOlder && (
              <div className="flex justify-center">
                <button className="btn btn-xs btn-secondary bg-white" onClick={state.loadOlder}>
                  {t('Messages précédents')}
                </button>
              </div>
            )}
            {chat.map((m) => (
              <MessageBubble key={m.id} m={m} thread={thread} onRetry={m.channel === 'sms' && !readOnly && !m.noRetry ? retry : undefined} />
            ))}
          </>
        )}
      </div>
      {!readOnly && !state.error && <SmsComposer state={state} name={name} company={company} lang={lang} noPhone={noPhone} />}
    </div>
  )
}

/** Text box, quick replies and « Envoyer »: the SMS leaves from the company's number (Twilio). */
function SmsComposer({ state, name, company, lang, noPhone }: { state: ThreadState; name: string; company?: CompanyId; lang: Lang; noPhone?: boolean }) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const co = company ? companyById(company) : undefined
  const tooLong = text.length > MAX_SMS
  // QA #19: a merge field left in the text ({date} with no appointment…) blocks sending until it is replaced.
  const unfilled = [...new Set(text.match(/\{[\p{Ll}_]+\}/gu) ?? [])]
  // The company's SMS templates (Paramètres › Modèles de messages), read when the menu is first opened.
  const [wantTemplates, setWantTemplates] = useState(false)
  const coUuid = companyUuid(company) ?? state.conversation?.company_id
  const templates = useMessageTemplates(coUuid, 'sms', wantTemplates)
  const conv = state.conversation
  const merge = {
    prénom: conv ? conv.first_name || conv.organization_name || conv.last_name || '' : name.split(' ')[0],
    représentant: signerName(),
    compagnie: REF.companies.find((c) => c.id === coUuid)?.name ?? co?.name,
  }

  const send = async (scheduledFor?: string) => {
    const body = text.trim()
    if (!body || tooLong || state.sending || unfilled.length) return
    setProblem(null)
    try {
      const m = await state.send(body, scheduledFor)
      setText('')
      if (scheduledFor) toast(t('Texto programmé · {when}', { when: scheduledLabel(scheduledFor) }))
      else if (m.status === 'failed') toast(t('Le fournisseur de textos a refusé le message'))
      else if (m.status === 'scheduled') toast(t('Envoi en attente : le fournisseur n’a pas encore répondu. Ne renvoyez pas le message.'))
    } catch (e) {
      setProblem(sendError(e))
    }
  }

  return (
    <div className="border-t border-hairline bg-white p-3 md:p-4 shrink-0">
      <div className="flex items-center gap-2 mb-2 flex-wrap text-2xs text-ink-mute">
        <span className="h-7 px-2.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-ink text-white">
          <MessageSquare className="w-3.5 h-3.5" />
          {t('Texto')}
        </span>
        <span className="ml-auto hidden sm:inline-flex items-center gap-1" data-client-lang={lang}>
          {co && t('De : numéro de {company}', { company: co.name })}
          {co && ' · '}
          <Languages className="w-3 h-3" />
          {t('Langue du client : {lang}', { lang: langName(lang) })}
        </span>
      </div>
      {/* QA #68: no number to text: said up front, and sending stays off. */}
      {noPhone && (
        <Notice tone="critical" className="mb-2">
          {t('Aucun numéro de téléphone : ajoutez-en un à la fiche pour envoyer un texto.')}
        </Notice>
      )}
      {problem && (
        <Notice tone="critical" className="mb-2">
          {problem}
        </Notice>
      )}
      {unfilled.length > 0 && (
        <Notice className="mb-2">{t('Remplacez {fields} dans le message avant de l’envoyer.', { fields: unfilled.join(', ') })}</Notice>
      )}
      <div className="rounded-lg border border-hairline-input focus-within:ring-2 focus-within:ring-ring focus-within:border-primary">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send()
          }}
          rows={2}
          disabled={state.sending}
          placeholder={t('Écrire à {name}…', { name })}
          className="w-full resize-none bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-ink-faint disabled:text-ink-mute"
          aria-label={t('Message')}
        />
        <div className="flex items-center gap-1 px-2 pb-2 flex-wrap">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setWantTemplates(true)
                setTemplatesOpen((o) => !o)
              }}
              className="btn btn-xs btn-ghost"
            >
              <FileText className="w-3.5 h-3.5" />
              {t('Modèles')}
            </button>
            {templatesOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setTemplatesOpen(false)} />
                <div className="absolute bottom-full mb-1 left-0 z-50 w-72 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in">
                  {templates.items === undefined ? (
                    <div className="flex justify-center py-3 text-ink-mute">
                      <LoaderCircle className="w-4 h-4 animate-spin" />
                    </div>
                  ) : templates.items.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-ink-mute">{templates.error ?? t('Aucun modèle de texto. Ajoutez-en dans Paramètres › Modèles de messages.')}</p>
                  ) : (
                    templates.items.map((tpl) => {
                      const body = fillTemplate(plainText(tpl.body), merge)
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setText(body)
                            setTemplatesOpen(false)
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-sand"
                        >
                          <span className="block text-sm font-medium text-ink">{tpl.name}</span>
                          <span className="block text-2xs text-ink-mute truncate">{body}</span>
                        </button>
                      )
                    })
                  )}
                </div>
              </>
            )}
          </div>
          <span className={cn('text-2xs tnum', tooLong ? 'text-tone-critical-ink font-semibold' : 'text-ink-faint')}>
            {text.length} / {MAX_SMS}
          </span>
          <span className="ml-auto" />
          <ScheduleSend disabled={!text.trim() || tooLong || state.sending || noPhone || unfilled.length > 0} onSchedule={(iso) => send(iso)} align="right" />
          <button type="button" onClick={() => void send()} disabled={!text.trim() || tooLong || state.sending || noPhone || unfilled.length > 0} className="btn btn-xs btn-primary">
            {state.sending ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {t('Envoyer')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** The SMS thread of a client or a lead, as a card (their file's « Conversation » tab). */
/**
 * `fill`: from lg up, the box takes the height left in its column (RecordLayout `fit`) instead of a fixed height;
 * the messages are positioned absolutely so a long thread never makes the row taller.
 */
export function ApiContactThread({ contact, name, company, lang, fill, noPhone }: { contact: ContactRef; name: string; company?: CompanyId; lang?: Lang; fill?: boolean; noPhone?: boolean }) {
  const state = useThread({ contact })
  return (
    <div className={cn('bg-white rounded-xl shadow-card overflow-hidden', fill && 'lg:relative lg:flex-1 lg:min-h-0')}>
      <ApiThreadView state={state} name={name} company={company} lang={lang} noPhone={noPhone} className={cn('h-[34rem]', fill && 'lg:h-auto lg:absolute lg:inset-0')} />
    </div>
  )
}
