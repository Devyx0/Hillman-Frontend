/**
 * Paramètres → Loi 25 with the backend (QA #60): the company's privacy officer, public address for privacy requests,
 * retention period and consent wording, saved on the company (PATCH /companies/:id/settings, admin of the company).
 * An empty field clears it (null).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { LoaderCircle, Save, ShieldCheck, UserRoundCheck } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import type { ApiCompanySettings, UpdateCompanySettingsBody } from '../../../api/types'
import { Card, Field } from '../../../components/ui'
import { Dropdown } from '../../../components/dropdown'
import { ErrorState, Notice, SkeletonRows } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import { COMPANIES, type CompanyId } from '../../../data/mock'
import { PRIVACY } from '../../../data/settings'
import { forgetConsentText } from '../../../data/consent-text'
import { useStore } from '../../../data/store'
import { useLeaveGuard } from '../../../lib/leave-guard'
import { toast } from '../../../lib/toast'
import { t } from '../../../i18n'
import { useScopeCompany } from './shared'

interface Form {
  officer: string
  email: string
  months: string
  consent: string
}
const toForm = (s: ApiCompanySettings): Form => ({
  officer: s.privacy_officer_name ?? '',
  email: s.privacy_email ?? '',
  months: s.privacy_retention_months == null ? '' : String(s.privacy_retention_months),
  consent: s.privacy_consent_text ?? '',
})
const EMPTY: Form = { officer: '', email: '', months: '', consent: '' }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_CONSENT = 2000

/** Field errors, the server's rules (email, 1 to 600 whole months, 2000 characters). */
function check(f: Form): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {}
  if (f.officer.trim().length > 120) e.officer = t('120 caractères maximum.')
  if (f.email.trim() && !EMAIL_RE.test(f.email.trim())) e.email = t('Courriel invalide.')
  if (f.months.trim()) {
    const n = Number(f.months.trim())
    if (!Number.isInteger(n) || n < 1 || n > 600) e.months = t('Durée entre 1 et 600 mois.')
  }
  if (f.consent.length > MAX_CONSENT) e.consent = t('{n} caractères maximum.', { n: MAX_CONSENT })
  return e
}

/** A field with its error under it. */
function ErrField({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <Field label={label}>
      {children}
      {error && (
        <span role="alert" className="block text-2xs font-semibold text-tone-critical-ink mt-1">
          {error}
        </span>
      )}
    </Field>
  )
}

export function ApiPrivacyTab() {
  useStore()
  const companies = COMPANIES.filter((c) => roleIn(c.id))
  const [scope, setScope, locked] = useScopeCompany(companies[0]?.id ?? 'toit')
  const company: CompanyId | undefined = companies.some((c) => c.id === scope) ? scope : companies[0]?.id
  const isAdmin = !!company && roleIn(company) === 'admin'
  const [state, setState] = useState<{ key: string; status: 'loading' | 'ready' | 'error'; saved: Form; error?: string }>({ key: '', status: 'loading', saved: EMPTY })
  const [form, setForm] = useState<Form>(EMPTY)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [serverErr, setServerErr] = useState('')
  const [tried, setTried] = useState(false)

  useEffect(() => {
    const uuid = companyUuid(company)
    if (!uuid || !company) return
    let live = true
    const key = `${company}/${attempt}`
    api.getCompanySettings(uuid).then(
      (s) => {
        if (!live) return
        const f = toForm(s)
        setState({ key, status: 'ready', saved: f })
        setForm(f)
      },
      (e) => live && setState({ key, status: 'error', saved: EMPTY, error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [company, attempt])

  const current = `${company}/${attempt}`
  const ready = state.key === current && state.status === 'ready'
  const dirty = ready && JSON.stringify(form) !== JSON.stringify(state.saved)
  useLeaveGuard(dirty)
  const errors = check(form)
  const shown = tried ? errors : {}
  const set = (k: keyof Form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    setServerErr('')
  }

  const save = async () => {
    const uuid = companyUuid(company)
    if (!uuid) return
    setTried(true)
    if (Object.keys(errors).length) return
    const body: UpdateCompanySettingsBody = {}
    const s = state.saved
    if (form.officer !== s.officer) body.privacy_officer_name = form.officer.trim() || null
    if (form.email !== s.email) body.privacy_email = form.email.trim() || null
    if (form.months !== s.months) body.privacy_retention_months = form.months.trim() ? Number(form.months.trim()) : null
    if (form.consent !== s.consent) body.privacy_consent_text = form.consent.trim() || null
    if (!Object.keys(body).length) return
    setBusy(true)
    try {
      const saved = toForm(await api.updateCompanySettings(uuid, body))
      setState((x) => ({ ...x, saved }))
      setForm(saved)
      setTried(false)
      forgetConsentText(uuid)
      toast(t('Paramètres Loi 25 enregistrés'))
    } catch (e) {
      setServerErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (c: CompanyId) => {
    setScope(c)
    setTried(false)
    setServerErr('')
  }
  const years = form.months.trim() && !errors.months ? Number(form.months) / 12 : null

  return (
    <div className="space-y-4">
      {!locked && companies.length > 1 && (
        <Field label={t('Compagnie')}>
          <Dropdown className="form-input w-56" value={company} onChange={(e) => switchTo(e.target.value as CompanyId)} aria-label={t('Compagnie')}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Dropdown>
        </Field>
      )}
      {state.key === current && state.status === 'error' ? (
        <ErrorState title={t('Impossible de charger les paramètres Loi 25')} onRetry={() => setAttempt((a) => a + 1)} />
      ) : !ready ? (
        <SkeletonRows rows={4} />
      ) : (
        <>
          {!isAdmin && <Notice tone="info">{t('Seul un administrateur de la compagnie peut modifier ces paramètres.')}</Notice>}
          {serverErr && <Notice tone="critical">{serverErr}</Notice>}
          <fieldset disabled={!isAdmin || busy} className="grid lg:grid-cols-2 gap-4 items-start min-w-0">
            <Card title={t('Responsable de la protection des renseignements personnels')} icon={UserRoundCheck}>
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <ErrField label={t('Nom')} error={shown.officer}>
                    <input className="form-input" value={form.officer} maxLength={120} onChange={(e) => set('officer', e.target.value)} placeholder={PRIVACY.officer} />
                  </ErrField>
                  <ErrField label={t('Courriel public')} error={shown.email}>
                    <input className="form-input" type="email" value={form.email} maxLength={254} onChange={(e) => set('email', e.target.value)} placeholder={PRIVACY.officerEmail} aria-invalid={!!shown.email} />
                  </ErrField>
                </div>
                <p className="text-xs text-ink-mute">{t('Son titre et ses coordonnées doivent être publiés sur le site web de chaque compagnie.')}</p>
                <ErrField label={t('Durée de conservation des dossiers (mois)')} error={shown.months}>
                  <input className="form-input w-32 tnum" inputMode="numeric" value={form.months} onChange={(e) => set('months', e.target.value.replace(/[^\d]/g, ''))} placeholder={String(PRIVACY.retentionYears * 12)} aria-invalid={!!shown.months} />
                </ErrField>
                <p className="text-xs text-ink-mute">
                  {years !== null ? t('Soit {n} ans.', { n: years.toLocaleString(undefined, { maximumFractionDigits: 1 }) }) + ' ' : ''}
                  {t('Après ce délai sans activité, les clients sont proposés pour anonymisation.')}
                </p>
              </div>
            </Card>
            <Card title={t('Texte de consentement')} icon={ShieldCheck}>
              <ErrField label={t('Texte montré aux clients')} error={shown.consent}>
                <textarea className="form-input min-h-[8rem] py-2" value={form.consent} onChange={(e) => set('consent', e.target.value)} placeholder={t(PRIVACY.smsConsentText)} aria-invalid={!!shown.consent} />
              </ErrField>
              <p className="text-2xs text-ink-mute mt-1.5 flex justify-between gap-2">
                <span>{t('{compagnie} est remplacé par le nom de la compagnie.')}</span>
                <span className="tnum">
                  {form.consent.length} / {MAX_CONSENT}
                </span>
              </p>
            </Card>
          </fieldset>
          {isAdmin && (
            <div className="flex items-center justify-end gap-3">
              {dirty && <span className="text-xs font-semibold text-tone-warn-ink">{t('Modifications non enregistrées')}</span>}
              <button className="btn btn-md btn-secondary" disabled={!dirty || busy} onClick={() => setForm(state.saved)}>
                {t('Annuler')}
              </button>
              <button className="btn btn-md btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
                {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {t('Enregistrer')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
