/**
 * The client page opened from the link the client received (#/portail/c/<token>), with no sign-in: the quote, its
 * client, company and rep come from the public /portal/<token>/… endpoints and are put into the same store the
 * staff preview uses, so the page renders the same way. Actions (plan pick, accept and sign, decline) go through the
 * token too.
 */
import * as api from '../api/endpoints'
import type { CancelReason, PortalAttachment, PortalCancellation, PortalQuoteResponse } from '../api/endpoints'
import type { ApiClient, ApiCompanySettings, ApiQuote } from '../api/types'
import { formatPhone, refusalApi } from '../api/mappers'
import { COMPANIES, REPS, type CompanyId } from './mock'
import { NUMBERING } from './settings'
import { REF, cacheClient, cacheQuote, ensureRep } from './api-sync'
import { updateQuote } from './store'
import { saveSignatureImage } from './signature-images'
import { setRefusalReasons } from './refusal-reasons'

export interface PublicPortal {
  no: string
  detail: ApiQuote
  settings: ApiCompanySettings | null
  extras: PortalExtras
}
/** What the client page shows besides the quote: files shared with the client, and the cancellation window. */
export interface PortalExtras {
  attachments: PortalAttachment[]
  /** null: not signed (or the staff preview, which has no link). */
  cancellation: PortalCancellation | null
  /** The company's active refusal reasons (the client's « Refuser » form); missing from older servers. */
  refusalReasons?: { key: string; label: string }[]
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
  // The company's reasons came with the quote (no sign-in to read them): the refused quote shows its reason's name.
  if (r.refusal_reasons && c) setRefusalReasons(c.id, r.refusal_reasons.map((x, i) => ({ ...x, sort_order: i, is_system: false, is_active: true })))
  cacheQuote(r.quote)
  // The signature saved on the server: shown again after a reload or on another device (not only this session's drawing).
  if (r.signature) {
    if (r.signature.url) saveSignatureImage(r.quote.id, r.signature.url)
    updateQuote(r.quote.id, { signature: { name: r.signature.name, at: r.signature.at, ip: '', device: 'portal' } })
  }
  return {
    no: r.quote.display_number,
    detail: r.quote,
    settings: c ? PUBLIC_SETTINGS.get(c.id) ?? null : null,
    extras: { attachments: r.attachments ?? [], cancellation: r.cancellation ?? null, refusalReasons: r.refusal_reasons },
  }
}

/** Links already counted as opened on this page (a reload after an action is not a new open). */
const opened = new Set<string>()

export async function loadPublicQuote(token: string) {
  const open = !opened.has(token)
  const r = apply(await api.portalQuote(token, open))
  opened.add(token)
  return r
}

/** The client includes or leaves out one add-on (protection plan or optional work): the server's new totals come back. */
export async function publicSetAddon(token: string, addonId: string, included: boolean) {
  return apply(await api.portalSetAddon(token, addonId, included))
}

export async function publicAccept(token: string, name: string, signaturePng: string, consentText: string) {
  return apply(await api.portalAccept(token, { signer_name: name, signature_png: signaturePng, consent_text: consentText }))
}

export async function publicRefuse(token: string, reason: string, comment?: string) {
  return apply(await api.portalRefuse(token, { reason: refusalApi(reason), comment: comment?.trim() || null }))
}

/** The client gives (or clears, null) their CAA-Québec member number: the quote comes back with the discount. */
export async function publicSetCaa(token: string, memberNumber: string | null) {
  return apply(await api.portalSetCaa(token, memberNumber))
}

/** The client's message to the team (« Texto » on the page). */
export const publicMessage = (token: string, body: string) => api.portalMessage(token, body.trim())

/** The client asks to cancel within the 10 days: the office is told and calls back (the status does not change). */
export async function publicCancel(token: string, reason: CancelReason, comment?: string) {
  return apply(await api.portalCancel(token, { reason, comment: comment?.trim() || null }))
}

/** Opens the PDF last sent to the client (short-lived signed link) in a new tab. */
export async function publicPdf(token: string) {
  return (await api.portalPdf(token)).url
}
