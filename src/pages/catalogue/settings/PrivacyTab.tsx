/** Paramètres → Loi 25: privacy officer, retention and consent wording. Demo: shown for reference only; with the backend, ApiPrivacyTab edits them. */
import type { ReactNode } from 'react'
import { ShieldCheck, UserRoundCheck } from 'lucide-react'
import { Card } from '../../../components/ui'
import { PRIVACY } from '../../../data/settings'
import { useStore } from '../../../data/store'
import { t } from '../../../i18n'
import { API_MODE } from '../../../api/config'
import { ApiPrivacyTab } from './ApiPrivacyTab'

export function PrivacyTab() {
  useStore()
  // With the backend: per company, editable by its admin (QA #60).
  if (API_MODE) return <ApiPrivacyTab />
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Card title={t('Responsable de la protection des renseignements personnels')} icon={UserRoundCheck}>
        <dl className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Item label={t('Nom')}>{PRIVACY.officer}</Item>
            <Item label={t('Courriel public')}>
              <a href={`mailto:${PRIVACY.officerEmail}`} className="text-primary-press hover:underline break-all">
                {PRIVACY.officerEmail}
              </a>
            </Item>
          </div>
          <p className="text-xs text-ink-mute">{t('Son titre et ses coordonnées doivent être publiés sur le site web de chaque compagnie.')}</p>
          <Item label={t('Durée de conservation des dossiers (années)')}>
            <span className="tnum">{PRIVACY.retentionYears}</span>
          </Item>
          <p className="text-xs text-ink-mute">{t('Après ce délai sans activité, les clients sont proposés pour anonymisation.')}</p>
        </dl>
      </Card>
      <Card title={t('Textes de consentement')} icon={ShieldCheck}>
        <dl className="space-y-3">
          <Item label={t('Consentement aux textos')}>
            <p className="rounded-lg bg-sand px-3 py-2 text-sm text-ink-secondary whitespace-pre-line">{t(PRIVACY.smsConsentText)}</p>
          </Item>
          <Item label={t('Formulaire web')}>
            <p className="rounded-lg bg-sand px-3 py-2 text-sm text-ink-secondary whitespace-pre-line">{t(PRIVACY.formConsentText)}</p>
          </Item>
          <p className="text-2xs text-ink-mute">{t('{compagnie} est remplacé par le nom de la compagnie.')}</p>
        </dl>
      </Card>
    </div>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="label-caps mb-1">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  )
}
