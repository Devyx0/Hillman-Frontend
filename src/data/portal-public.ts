/**
 * The client page opened from the link the client received (#/portail/c/<token>), with no sign-in: the quote, its
 * client, company and rep come from the public /portal/<token>/… endpoints and are put into the same store the
 * staff preview uses, so the page renders the same way. Actions (plan pick, accept and sign, decline) go through the
 * token too.
 */
import * as api from '../api/endpoints'
import type { PortalQuoteResponse } from '../api/endpoints'
import type { ApiClient, ApiCompanySettings, ApiQuote } from '../api/types'
import { formatPhone, refusalApi } from '../api/mappers'
import { COMPANIES, REPS, type CompanyId } from './mock'
import { NUMBERING } from './settings'
import { REF, cacheClient, cacheQuote, ensureRep } from './api-sync'
import { updateQuote } from './store'
import { saveSignatureImage } from './signature-images'

export interface PublicPortal {
  no: string
  detail: ApiQuote
  settings: ApiCompanySettings | null
}

/** Settings of the company behind each link loaded on this page (usePortalCompany reads them without signing in). */
export const PUBLIC_SETTINGS = new Map<string, ApiCompanySettings>()

function apply(r: PortalQuoteResponse): PublicPortal {
  const c = r.company
  if (c) {
    const slug = c.slug as CompanyId
    REF.uuidBySlug.set(slug, c.id)
    REF.slugByUuid.set(c.id, slug)
    const ui = COMPANIES.find((x) => x.id === slug)
    if (ui) Object.assign(ui, { name: c.name, phone: formatPhone(c.phone) || c.phone || '', rbq: c.rbq_number ?? '', code: c.quote_prefix ?? '' })
    if (NUMBERING[slug]) NUMBERING[slug].prefix = c.quote_prefix ?? ''
    PUBLIC_SETTINGS.set(c.id, { ...c, twilio_phone: null } as ApiCompanySettings)
  }
  if (r.rep) {
    ensureRep(r.rep.id, r.rep.first_name, r.rep.last_name, c ? (c.slug as CompanyId) : 'all')
    const rep = REPS.find((x) => x.id === r.rep!.id)
    if (rep && r.rep.phone) rep.phone = formatPhone(r.rep.phone)
  }
  if (r.client) {
    cacheClient({
      ...r.client,
      merged_into_client_id: null,
      quotes_count: 1,
      lifetime_value: '0',
      last_activity_at: r.quote.quote_date,
      sms_consent: false,
    } as ApiClient)
  }
  cacheQuote(r.quote)
  // The signature saved on the server: shown again after a reload or on another device (not only this session's drawing).
  if (r.signature) {
    if (r.signature.url) saveSignatureImage(r.quote.id, r.signature.url)
    updateQuote(r.quote.id, { signature: { name: r.signature.name, at: r.signature.at, ip: '', device: 'portal' } })
  }
  return { no: r.quote.display_number, detail: r.quote, settings: c ? PUBLIC_SETTINGS.get(c.id) ?? null : null }
}

/** Links already counted as opened on this page (a reload after an action is not a new open). */
const opened = new Set<string>()

export async function loadPublicQuote(token: string) {
  const open = !opened.has(token)
  const r = apply(await api.portalQuote(token, open))
  opened.add(token)
  return r
}

/** The client picks one protection plan (or none): the plan picked goes in, the one picked before comes out. */
export async function publicPickPlan(token: string, pick: string | null, previous: string | null) {
  let r: PortalQuoteResponse | undefined
  if (previous && previous !== pick) r = await api.portalSetAddon(token, previous, false)
  if (pick) r = await api.portalSetAddon(token, pick, true)
  return r ? apply(r) : undefined
}

export async function publicAccept(token: string, name: string, signaturePng: string, consentText: string) {
  return apply(await api.portalAccept(token, { signer_name: name, signature_png: signaturePng, consent_text: consentText }))
}

export async function publicRefuse(token: string, reason: string, comment?: string) {
  return apply(await api.portalRefuse(token, { reason: refusalApi(reason), comment: comment?.trim() || null }))
}

/** Opens the PDF last sent to the client (short-lived signed link) in a new tab. */
export async function publicPdf(token: string) {
  return (await api.portalPdf(token)).url
}
