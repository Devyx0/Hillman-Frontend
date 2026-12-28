/** The SMS consent wording of a company (Paramètres › Loi 25, QA #60), shown on the client form and kept as proof. */
import { useEffect, useState } from 'react'
import * as api from '../api/endpoints'
import { API_MODE } from '../api/config'
import { t } from '../i18n'
import { companyUuid } from './api-sync'
import type { CompanyId } from './mock'
import { PRIVACY } from './settings'

// ── Loi 25 consent wording of a company (QA #60) ───────────────────────────────────────────────────────────────
const consentTexts = new Map<string, string | null>()
/**
 * The SMS consent wording shown to a client: the company's (Paramètres › Loi 25) when one is set, else the default.
 * « {compagnie} » is replaced by the company's name. Read once per company.
 */
export function useConsentText(company: CompanyId, companyName: string): string {
  const uuid = API_MODE ? companyUuid(company) : undefined
  const [, setLoaded] = useState(0)
  useEffect(() => {
    if (!uuid || consentTexts.has(uuid)) return
    let live = true
    const done = (v: string | null) => {
      consentTexts.set(uuid, v)
      if (live) setLoaded((n) => n + 1)
    }
    api.getCompanySettings(uuid).then((s) => done(s.privacy_consent_text?.trim() || null), () => done(null))
    return () => {
      live = false
    }
  }, [uuid])
  const own = uuid ? consentTexts.get(uuid) : null
  return own ? own.replace(/\{compagnie\}/g, companyName) : t(PRIVACY.smsConsentText, { compagnie: companyName })
}
/** After Paramètres › Loi 25 saves, forms read the new wording. */
export function forgetConsentText(companyUuid: string) {
  consentTexts.delete(companyUuid)
}
