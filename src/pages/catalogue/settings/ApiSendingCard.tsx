/**
 * Paramètres → Compagnies → Connexions with the backend: the company's SMS number and e-mail sender
 * (PATCH /companies/:id/sending, admin of the company). Quotes, follow-ups and conversations are sent from them;
 * inbound SMS to the number are routed to this company. Empty = not set (that channel cannot send).
 */
import { useState } from 'react'
import { LoaderCircle, Mail, MessageSquare, PlugZap } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { API_URL } from '../../../api/config'
import { ApiError, errorMessage } from '../../../api/http'
import type { ApiCompanySettings } from '../../../api/types'
import { Card, Field } from '../../../components/ui'
import { Notice, confirmAction } from '../../../components/states'
import { toast } from '../../../lib/toast'
import { cn } from '../../../lib/utils'
import { t } from '../../../i18n'
import { ConnectionBadge, CopyField } from './shared'

type Key = 'twilio_phone' | 'email_from'

/** The message of a server validation error on `key` (path « /twilio_phone » or « twilio_phone »). */
function fieldError(e: unknown, key: Key): string | undefined {
  if (!(e instanceof ApiError) || e.code !== 'VALIDATION' || !Array.isArray(e.details)) return undefined
  const d = (e.details as { path?: unknown; message?: unknown }[]).find((x) => typeof x?.path === 'string' && x.path.split(/[/.]/).filter(Boolean).pop() === key)
  return typeof d?.message === 'string' ? t(d.message) : undefined
}

/** +14185550142 → « 418 555-0142 »; other numbers as stored. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return ''
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164)
  return m ? `${m[1]} ${m[2]}-${m[3]}` : e164
}

export function ApiSendingCard({ settings, canEdit, onSaved }: { settings: ApiCompanySettings; canEdit: boolean; onSaved: (s: ApiCompanySettings) => void }) {
  const stored: Record<Key, string> = { twilio_phone: formatPhone(settings.twilio_phone), email_from: settings.email_from ?? '' }
  const [draft, setDraft] = useState(stored)
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({})
  const [busy, setBusy] = useState<Key | null>(null)

  const save = async (k: Key, value: string | null) => {
    setBusy(k)
    setErrors((e) => ({ ...e, [k]: undefined }))
    try {
      const s = await api.updateCompanySending(settings.id, { [k]: value })
      onSaved(s)
      setDraft((d) => ({ ...d, [k]: k === 'twilio_phone' ? formatPhone(s.twilio_phone) : (s.email_from ?? '') }))
      toast(
        k === 'twilio_phone'
          ? value === null ? t('Numéro texto retiré') : t('Numéro texto enregistré')
          : value === null ? t("Adresse d'envoi retirée") : t("Adresse d'envoi enregistrée"),
      )
    } catch (e) {
      setErrors((x) => ({ ...x, [k]: fieldError(e, k) ?? errorMessage(e) }))
    } finally {
      setBusy(null)
    }
  }
  const submit = (k: Key) => {
    const v = draft[k].trim()
    if (!v) return void clear(k)
    void save(k, v)
  }
  const clear = async (k: Key) => {
    const body =
      k === 'twilio_phone'
        ? t('Les soumissions, relances et conversations de {name} ne pourront plus partir par texto, et les textos reçus ne lui seront plus acheminés.', { name: settings.name })
        : t('Les soumissions et relances de {name} ne pourront plus partir par courriel.', { name: settings.name })
    if (!(await confirmAction({ title: k === 'twilio_phone' ? t('Retirer le numéro texto?') : t("Retirer l'adresse d'envoi?"), body, confirmLabel: t('Retirer'), danger: true }))) {
      setDraft((d) => ({ ...d, [k]: stored[k] }))
      return
    }
    void save(k, null)
  }

  const row = (k: Key, label: string, placeholder: string, inputMode: 'tel' | 'email') => {
    const dirty = draft[k].trim() !== stored[k]
    return (
      <Field label={label}>
        <div className="flex flex-wrap gap-2">
          <input
            className={cn('form-input flex-1 min-w-[12rem]', k === 'twilio_phone' && 'tnum', errors[k] && 'border-tone-critical')}
            value={draft[k]}
            onChange={(e) => {
              setDraft((d) => ({ ...d, [k]: e.target.value }))
              setErrors((x) => ({ ...x, [k]: undefined }))
            }}
            onKeyDown={(e) => e.key === 'Enter' && dirty && submit(k)}
            placeholder={placeholder}
            inputMode={inputMode}
            aria-invalid={!!errors[k]}
            disabled={!canEdit || busy !== null}
          />
          {canEdit && (
            <button className="btn btn-sm btn-secondary shrink-0" disabled={!dirty || busy !== null} onClick={() => submit(k)}>
              {busy === k && <LoaderCircle className="w-4 h-4 animate-spin" />}
              {t('Enregistrer')}
            </button>
          )}
          {canEdit && stored[k] && !dirty && (
            <button className="btn btn-sm btn-ghost shrink-0" disabled={busy !== null} onClick={() => void clear(k)}>
              {t('Retirer')}
            </button>
          )}
        </div>
        {errors[k] && <span className="text-2xs text-tone-critical-ink font-medium">{errors[k]}</span>}
      </Field>
    )
  }

  return (
    <Card title={t('Connexions')} icon={PlugZap}>
      <div className="grid xl:grid-cols-2 gap-6">
        <section className="space-y-3 min-w-0">
          <header className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-ink flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-ink-mute" />
              {t('Numéro texto')}
            </h4>
            <ConnectionBadge state={settings.twilio_phone ? 'connecte' : 'non_configure'} />
          </header>
          {row('twilio_phone', t('Numéro du compte Twilio'), '418 555-0142', 'tel')}
          <p className="text-2xs text-ink-mute">{t('Les soumissions, relances et conversations partent de ce numéro, et les textos reçus sur ce numéro arrivent dans les conversations de cette compagnie.')}</p>
          {settings.twilio_phone && API_URL && (
            <div className="space-y-1">
              <p className="text-2xs text-ink-mute">{t('Dans Twilio, réglez le webhook « A message comes in » de ce numéro (POST) sur :')}</p>
              <CopyField value={`${API_URL}/webhooks/twilio/sms`} label={t('Webhook Twilio')} />
            </div>
          )}
        </section>
        <section className="space-y-3 min-w-0">
          <header className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-ink flex items-center gap-2">
              <Mail className="w-4 h-4 text-ink-mute" />
              {t("Adresse d'envoi des courriels")}
            </h4>
            <ConnectionBadge state={settings.email_from ? 'connecte' : 'non_configure'} />
          </header>
          {row('email_from', t("Adresse d'envoi"), 'soumissions@exemple.com', 'email')}
          <p className="text-2xs text-ink-mute">{t('Le domaine de l’adresse doit être vérifié dans Resend. Le nom de la compagnie ({name}) est affiché comme expéditeur.', { name: settings.name })}</p>
          {!settings.email_from && <Notice tone="info">{t('Sans adresse d’envoi, les soumissions et relances de cette compagnie ne peuvent pas partir par courriel.')}</Notice>}
        </section>
      </div>
    </Card>
  )
}
