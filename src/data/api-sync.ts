/**
 * API mode: loads the backend's data into the UI's collections (CLIENTS, QUOTES, LEADS, REPS, COMPANIES,
 * WORK_TYPES, LEAD_SOURCES…) and keeps them in step after each change. The collections stay the single source
 * the screens read; here they become a cache of the server.
 *
 * Collections are mutated in place (splice / Object.assign) because modules hold references to them.
 */
import * as api from '../api/endpoints'
import { STATUS_FR, REFUSAL_CHOICES, STAGE_FR, CLIENT_TYPE_FR, formatPhone, phoneOrText, localDate, localDateTime, subtotalFromTotal, toNum } from '../api/mappers'
import type { ApiCatalogue, ApiClient, ApiCompany, ApiCompanySettings, ApiLead, ApiLeadSource, ApiQuote, ApiQuoteListItem, ApiRepresentative, ApiWorkType, LeadStage, MeResponse, Uuid } from '../api/types'
import { CLIENTS, COMPANIES, LEADS, ME, isHiddenCompany, QUOTES, REPS, THREADS, TODAY, WORK_TYPES, type Appointment, type Client, type CompanyId, type Lead, type Rep } from './mock'
import { LEAD_SOURCES, NUMBERING, REFUSAL_REASONS } from './settings'
import { commit, onCommit, type QuoteRecord } from './store'
import { saveSignatureImage } from './signature-images'
import { findIndexed, replaceAll } from './indexed'
import { loadRefusalReasons, onRefusalReasons, refusalLabel, resetRefusalReasons } from './refusal-reasons'
import { clearSnapshots, readSnapshot, writeSnapshot } from './persist'
import { API_MODE, API_URL } from '../api/config'
import { getLang, locale } from '../i18n'
import { reloadAgenda, resetAgenda } from './agenda-api'
import { clearLists, invalidateLists } from './remote-list'
import { clearLeadStages } from './lead-stages'
import { clearQuoteStatuses } from './quote-statuses'

const KNOWN_SLUGS: CompanyId[] = ['toit', 'sg', 'reno']

/** Reference data of the signed-in user, as the API returned it. */
export const REF = {
  me: null as MeResponse | null,
  companies: [] as ApiCompany[],
  /** Uuids of the hidden companies (HIDDEN_COMPANIES): their rows are left out of every list. */
  hiddenIds: new Set<Uuid>(),
  /** CompanyId (slug) ↔ company uuid. */
  uuidBySlug: new Map<CompanyId, Uuid>(),
  slugByUuid: new Map<Uuid, CompanyId>(),
  workTypes: new Map<CompanyId, ApiWorkType[]>(),
  reps: new Map<CompanyId, ApiRepresentative[]>(),
  sources: [] as ApiLeadSource[],
  /** Some lists stopped at their cap: more rows exist on the server. */
  truncated: { clients: false, quotes: false, leads: false },
  /**
   * Background loading: 'loading' = first load on this device, the lists are still filling in;
   * 'refreshing' = showing the data saved on this device while the server's is read; 'error' = that refresh failed.
   */
  sync: { state: 'idle' as 'idle' | 'loading' | 'refreshing' | 'error', loaded: 0 },
}

/** A row of a hidden company (by its company uuid): kept out of the screens. */
export const isHiddenCompanyId = (uuid: Uuid | null | undefined) => !!uuid && REF.hiddenIds.has(uuid)
export const companyUuid = (slug: CompanyId | string | undefined): Uuid | undefined => (slug ? REF.uuidBySlug.get(slug as CompanyId) : undefined)
export const companySlug = (uuid: Uuid | null | undefined): CompanyId | undefined => (uuid ? REF.slugByUuid.get(uuid) : undefined)
export const companyRates = (slug: CompanyId) => {
  const c = REF.companies.find((x) => x.slug === slug)
  // The database stores the rates as percents (5, 9.975).
  return { gst: toNum(c?.gst_rate ?? '5') / 100, qst: toNum(c?.qst_rate ?? '9.975') / 100 }
}
export const workTypeByName = (slug: CompanyId, name: string) => REF.workTypes.get(slug)?.find((w) => w.name === name)
export const workTypeById = (slug: CompanyId, id: Uuid | null | undefined) => (id ? REF.workTypes.get(slug)?.find((w) => w.id === id) : undefined)
export const sourceByName = (name: string | undefined) => REF.sources.find((s) => s.name === name)
export const sourceById = (id: Uuid | null | undefined) => REF.sources.find((s) => s.id === id)
/** Sales reps of a company (the « Représentant » pickers). Same objects as in REPS. */
export function repsOf(slug: CompanyId | undefined): Rep[] {
  if (!slug) return []
  const ids = new Set((REF.reps.get(slug) ?? []).map((r) => r.id))
  return REPS.filter((r) => ids.has(r.id))
}

/** Role of the signed-in user in a company. */
export const roleIn = (slug: CompanyId | string) => REF.me?.memberships.find((m) => m.slug === slug)?.role
/** Admin or coordination of the company: sees costs and margins (the API sends them only to these roles). */
export const isCostViewer = (slug: CompanyId | string) => ['admin', 'coordination'].includes(roleIn(slug) ?? '')

// ── Reps ─────────────────────────────────────────────────────────────────────
const ROLE_FR: Record<string, string> = { admin: 'Administrateur', coordination: 'Coordonnatrice', representative: 'Représentant' }

/** Stable avatar colour token (data-1 … data-10) from an id. */
function colorFor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 10
  return `data-${h + 1}`
}

/** Add (or update) a person in REPS so every screen can show their name; unknown people get a minimal entry. */
export function ensureRep(id: Uuid | null | undefined, first?: string | null, last?: string | null, company?: CompanyId | 'all') {
  if (!id) return
  const name = `${first ?? ''} ${last ?? ''}`.trim()
  const existing = REPS.find((r) => r.id === id)
  if (existing) {
    if (name && existing.name === '—') Object.assign(existing, { name, first: first ?? existing.first })
    if (company && existing.company !== company && existing.company !== 'all') existing.company = 'all'
    return
  }
  REPS.push({ id, name: name || '—', first: first || name || '—', company: company ?? 'all', role: '', phone: '', color: colorFor(id), territory: '' })
}

// ── Mapping: API → UI ────────────────────────────────────────────────────────
const fullNameOf = (first: string | null, last: string | null) => `${first ?? ''} ${last ?? ''}`.trim()

/** During a bulk load: the rows already on screen, by id (fields with no API yet are carried over from them). */
let bulk: { clients: Map<string, Client>; leads: Map<string, Lead> } | null = null

export function mapClient(c: ApiClient): Client {
  // Tags have no API yet: they stay as set on this device. Language and source come from the server.
  const prev = bulk ? bulk.clients.get(c.id) : findIndexed(CLIENTS, 'id', (x) => x.id, c.id)
  return {
    id: c.id,
    first: c.first_name ?? '',
    last: c.last_name ?? '',
    company: c.organization_name ?? undefined,
    phone: formatPhone(c.phone),
    mobile: c.alternate_phone ? formatPhone(c.alternate_phone) : undefined,
    email: c.email ?? '',
    no: c.civic_number ?? '',
    street: c.street ?? '',
    city: c.city ?? '',
    postal: c.postal_code ?? '',
    since: (c.created_at ?? '').slice(0, 4),
    tags: prev?.tags ?? [],
    source: (c.source_id !== undefined ? sourceById(c.source_id)?.name : prev?.source) ?? '',
    lifetime: toNum(c.lifetime_value),
    quotes: c.quotes_count,
    lastActivity: localDate(c.last_activity_at) || TODAY,
    createdAt: localDate(c.created_at) || undefined,
    consentSms: c.sms_consent,
    type: CLIENT_TYPE_FR[c.client_type] ?? 'Résidentiel',
    language: c.language ?? prev?.language ?? 'fr',
    companyId: companySlug(c.company_id),
  }
}

/** Days between a date (YYYY-MM-DD) and today. */
const daysSince = (iso: string) => Math.max(0, Math.round((new Date(TODAY + 'T12:00').getTime() - new Date(iso + 'T12:00').getTime()) / 864e5))

/**
 * Refusal reason of a list row. The list carries only the built-in value (other for a company's own reason): a key
 * already read from the full quote is kept.
 */
function listRefusal(q: ApiQuoteListItem): Pick<QuoteRecord, 'refusalReason' | 'refusalReasonKey'> {
  if (!q.refusal_reason) return { refusalReason: undefined, refusalReasonKey: undefined }
  const prev = findIndexed(QUOTES, 'id', (x) => x.id, q.id) as QuoteRecord | undefined
  // Older servers send only the built-in value (other for a custom reason): keep the key already known then.
  const key = q.refusal_reason_key ?? (q.refusal_reason === 'other' && prev?.refusalReasonKey ? prev.refusalReasonKey : q.refusal_reason)
  return { refusalReasonKey: key, refusalReason: refusalLabel(q.company_id, key, q.refusal_reason, q.refusal_reason_label) }
}

export function mapQuote(q: ApiQuoteListItem): QuoteRecord {
  const company = companySlug(q.company_id) ?? 'toit'
  const rates = companyRates(company)
  const total = toNum(q.total_amount)
  ensureRep(q.assigned_user_id, q.rep_first_name, q.rep_last_name, company)
  return {
    id: q.id,
    no: q.display_number,
    clientId: q.client_id,
    company,
    repId: q.assigned_user_id ?? '',
    status: STATUS_FR[q.status] ?? q.status,
    date: q.quote_date,
    amount: subtotalFromTotal(total, rates.gst, rates.qst),
    total,
    cost: toNum(q.estimated_cost_amount),
    marginPct: q.margin_pct === undefined ? undefined : q.margin_pct === null ? null : toNum(q.margin_pct),
    source: q.source_name,
    workType: q.work_type_name ?? '',
    workSummary: q.work_summary ?? undefined,
    city: q.site_city ?? '',
    views: q.view_count,
    lastViewed: q.last_viewed_at ? localDate(q.last_viewed_at) : undefined,
    daysInStatus: daysSince(q.quote_date),
    hot: false,
    nextActionDate: TODAY,
    ...listRefusal(q),
    followUpStopped: q.follow_ups_stopped_at ? (STATUS_FR[q.status] ?? 'Arrêtées') : undefined,
    parentId: q.variant_of_quote_id ?? undefined,
    variantLabel: q.variant_label ?? undefined,
    legacy: !!q.is_migrated,
  }
}

/** A full quote (GET /quotes/:id and every quote mutation) as a list row. Keeps the client / rep names already known. */
export function mapQuoteDetail(q: ApiQuote): QuoteRecord {
  const prev = findIndexed(QUOTES, 'id', (x) => x.id, q.id) as QuoteRecord | undefined
  const company = companySlug(q.company_id) ?? 'toit'
  const client = findIndexed(CLIENTS, 'id', (c) => c.id, q.client_id)
  return {
    ...(prev ?? {}),
    id: q.id,
    no: q.display_number,
    clientId: q.client_id,
    company,
    repId: q.assigned_user_id ?? '',
    status: STATUS_FR[q.status] ?? q.status,
    date: q.quote_date,
    amount: toNum(q.subtotal_amount),
    total: toNum(q.total_amount),
    cost: q.costs ? toNum(q.costs.estimated_cost_amount) : (prev?.cost ?? 0),
    marginPct: q.costs ? (q.costs.margin_pct === null ? null : toNum(q.costs.margin_pct)) : prev?.marginPct,
    source: sourceById(q.source_id)?.name ?? prev?.source ?? '',
    workType: q.work_type?.name ?? '',
    workSummary: q.work_summary ?? undefined,
    city: q.site_city ?? client?.city ?? '',
    views: q.view_count,
    lastViewed: q.last_viewed_at ? localDate(q.last_viewed_at) : undefined,
    daysInStatus: daysSince(q.quote_date),
    hot: false,
    nextActionDate: prev?.nextActionDate ?? TODAY,
    refusalReasonKey: q.refusal_reason_key ?? q.refusal_reason ?? undefined,
    refusalReason: refusalLabel(q.company_id, q.refusal_reason_key ?? q.refusal_reason, q.refusal_reason, q.refusal_reason_label),
    followUpStopped: q.follow_ups_stopped_at ? (STATUS_FR[q.status] ?? 'Arrêtées') : undefined,
    parentId: q.variant_of_quote_id ?? undefined,
    variantLabel: q.variant_label ?? undefined,
    leadId: q.lead_id ?? undefined,
    legacy: !!q.is_migrated,
    // The signature saved on the server (name and time); the image is kept by cacheQuote. The server keeps no IP.
    signature: q.signature ? { name: q.signature.name, at: q.signature.at, ip: '', device: q.signature.in_person ? 'tablet' : 'portal' } : prev?.signature,
    // « Décision du client »: accepted at the office (phone or in person) and the refusal comment, from the server.
    officeAcceptance: q.accepted_via === 'office' && q.accepted_at ? { at: q.accepted_at } : undefined,
    refusalComment: q.refusal_comment ?? undefined,
  } as QuoteRecord
}

/** "il y a 5 min", "hier 18 h 22", "mar. 9 h 05"… in the UI language, computed when displayed. */
export function agoLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const en = getLang() === 'en'
  const mins = Math.floor((Date.now() - d.getTime()) / 60000)
  const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }).replace(':', en ? ':' : ' h ')
  if (mins < 1) return en ? 'Just now' : "À l'instant"
  if (mins < 60) return en ? `${mins} min ago` : `il y a ${mins} min`
  const day = localDate(d)
  const yesterday = localDate(new Date(Date.now() - 864e5))
  if (day === TODAY) return en ? `${Math.floor(mins / 60)} h ago` : `il y a ${Math.floor(mins / 60)} h`
  if (day === yesterday) return en ? `yesterday ${time}` : `hier ${time}`
  if (mins < 7 * 1440) return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${time}`
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function mapLead(l: ApiLead): Lead & { clientId?: string } {
  const company = companySlug(l.company_id) ?? 'toit'
  // The booked slot label has no API yet (agenda): kept as set on this device.
  const booked = (bulk ? bulk.leads.get(l.id) : findIndexed(LEADS, 'id', (x) => x.id, l.id))?.booked
  ensureRep(l.assigned_user_id, l.rep_first_name, l.rep_last_name, company)
  const lead = {
    id: l.id,
    name: phoneOrText(l.organization_name || fullNameOf(l.first_name, l.last_name) || '—'),
    phone: formatPhone(l.phone),
    email: l.email ?? undefined,
    city: l.city ?? '',
    company,
    channel: l.source_name,
    sourceId: l.source_id,
    received: localDateTime(l.created_at),
    receivedAt: l.created_at,
    stageChangedAt: l.stage_changed_at ?? undefined,
    ago: '',
    message: l.request_message ?? '',
    aiSummary: l.ai_summary ?? '',
    score: 0,
    // A stage the company added keeps its key (its name comes from GET /companies/:id/lead-stages).
    status: STAGE_FR[l.stage as LeadStage] ?? l.stage,
    stageKey: l.stage,
    repId: l.assigned_user_id ?? undefined,
    createdBy: l.created_by_user_id ?? undefined,
    clientId: l.client_id ?? undefined,
    address: l.address ?? undefined,
    booked,
  }
  // Relative time follows the clock and the UI language: computed on read.
  Object.defineProperty(lead, 'ago', { get: () => agoLabel(l.created_at), enumerable: true, configurable: true })
  return lead
}

// ── Cache updates ────────────────────────────────────────────────────────────
type Kind = 'client' | 'quote' | 'lead'
/** Rows changed on this device while a background load runs: the load keeps these instead of its older copy. */
const touched = new Map<string, 'set' | 'del'>()
const touch = (kind: Kind, id: string, how: 'set' | 'del') => {
  if (REF.sync.state === 'loading' || REF.sync.state === 'refreshing') touched.set(`${kind}:${id}`, how)
}

function upsert<T extends { id: string }>(list: T[], item: T, atStart = true) {
  const i = list.findIndex((x) => x.id === item.id)
  if (i >= 0) list[i] = item
  else if (atStart) list.unshift(item)
  else list.push(item)
}

export function cacheClient(c: ApiClient): Client {
  const mapped = mapClient(c)
  upsert(CLIENTS, mapped)
  touch('client', mapped.id, 'set')
  invalidateLists('clients')
  commit()
  return mapped
}

export function cacheQuote(q: ApiQuote): QuoteRecord {
  // Every quote row needs its client in CLIENTS (screens read the name): add a stub until the record is loaded.
  if (!findIndexed(CLIENTS, 'id', (c) => c.id, q.client_id)) {
    CLIENTS.push({ id: q.client_id, first: '', last: '—', phone: '', email: '', no: q.site_civic_number ?? '', street: q.site_street ?? '', city: q.site_city ?? '', postal: q.site_postal_code ?? '', since: '', tags: [], source: '', lifetime: 0, quotes: 0, lastActivity: q.quote_date, consentSms: false, type: 'Résidentiel', language: 'fr', companyId: companySlug(q.company_id), partial: true })
    void api.getClient(q.client_id).then(cacheClient, () => undefined)
  }
  const mapped = mapQuoteDetail(q)
  if (q.signature?.url) saveSignatureImage(q.id, q.signature.url)
  upsert(QUOTES as QuoteRecord[], mapped)
  touch('quote', mapped.id, 'set')
  invalidateLists('quotes')
  commit()
  return mapped
}

export function cacheLead(l: ApiLead): Lead {
  const mapped = mapLead(l)
  upsert(LEADS, mapped)
  touch('lead', mapped.id, 'set')
  invalidateLists('leads')
  commit()
  return mapped
}

export function uncache(kind: 'client' | 'quote' | 'lead', id: string) {
  if (kind === 'client') {
    // A deleted client's quotes are kept (soft delete); they leave the lists with it, so no row points at nothing.
    for (let i = QUOTES.length - 1; i >= 0; i--)
      if (QUOTES[i].clientId === id) {
        touch('quote', QUOTES[i].id, 'del')
        QUOTES.splice(i, 1)
      }
  }
  touch(kind, id, 'del')
  const list: { id: string }[] = kind === 'client' ? CLIENTS : kind === 'quote' ? QUOTES : LEADS
  const i = list.findIndex((x) => x.id === id)
  if (i >= 0) list.splice(i, 1)
  invalidateLists(kind === 'client' ? 'clients' : kind === 'quote' ? 'quotes' : 'leads')
  commit()
}

/** Copy the fields `fresh` has onto `row` (keeps what only a fuller copy carries, e.g. a quote's signature). */
function mergeInto<T extends object>(row: T, fresh: T) {
  // A computed field (a lead's « il y a… ») stays computed: only plain values are copied.
  for (const [k, v] of Object.entries(fresh)) if (v !== undefined && !Object.getOwnPropertyDescriptor(row, k)?.get) (row as Record<string, unknown>)[k] = v
}
/** One pass: a map of the ids already cached, then update in place or append. */
function mergeAll<T extends { id: string }>(list: T[], fresh: T[]) {
  const at = new Map(list.map((x, i) => [x.id, i]))
  for (const f of fresh) {
    const i = at.get(f.id)
    if (i !== undefined) mergeInto(list[i], f)
    else at.set(f.id, list.push(f) - 1)
  }
}

/**
 * Rows read by a list page (GET /quotes, /clients, /leads) into the cache, so every screen finds them by id. The list
 * keeps which ids it showed (data/remote-list); a row already known is updated in place. One commit.
 */
export function mergeRows(kind: 'quotes', items: ApiQuoteListItem[]): string[]
export function mergeRows(kind: 'clients', items: ApiClient[]): string[]
export function mergeRows(kind: 'leads', items: ApiLead[]): string[]
export function mergeRows(kind: 'quotes' | 'clients' | 'leads', items: (ApiQuoteListItem | ApiClient | ApiLead)[]): string[] {
  const shown = items.filter((x) => !isHiddenCompanyId(x.company_id))
  if (kind === 'quotes') {
    const quotes = shown as ApiQuoteListItem[]
    const known = new Set(CLIENTS.map((c) => c.id))
    const stubs: Client[] = []
    for (const q of quotes) if (!known.has(q.client_id)) {
      known.add(q.client_id)
      stubs.push(stubClient(q))
    }
    CLIENTS.push(...stubs)
    mergeAll(QUOTES as QuoteRecord[], quotes.map(mapQuote))
    // Quote rows carry only the client's name: read the full records (email, phone, address) in the background.
    fillPartialClients(quotes.map((q) => q.client_id))
  } else if (kind === 'clients') mergeAll(CLIENTS, (shown as ApiClient[]).map(mapClient))
  else mergeAll(LEADS, (shown as ApiLead[]).map(mapLead))
  commit()
  return shown.map((x) => x.id)
}

/**
 * Background read of the clients that are still stubs (`partial`, made from a quote row with only the name), so lists
 * show their email and phone. GET /clients/:id, a few at a time; each client is asked for once per session, and the
 * records are kept with the rest of the cache (snapshot) for the next visit.
 */
const clientFill = { queued: new Set<string>(), running: 0 }
const CLIENT_FILL_PARALLEL = 4
function fillPartialClients(ids: string[]) {
  for (const id of ids) {
    if (clientFill.queued.has(id)) continue
    const c = findIndexed(CLIENTS, 'id', (x) => x.id, id)
    if (c && !c.partial) continue
    clientFill.queued.add(id)
    pendingFill.push(id)
  }
  pumpClientFill()
}
const pendingFill: string[] = []
function pumpClientFill() {
  while (clientFill.running < CLIENT_FILL_PARALLEL && pendingFill.length) {
    const id = pendingFill.shift()!
    clientFill.running++
    api.getClient(id).then(
      (c) => {
        // Only fill a stub: a record read meanwhile (client page, edit) is already complete.
        const cur = findIndexed(CLIENTS, 'id', (x) => x.id, id)
        if (!cur || cur.partial) {
          upsert(CLIENTS, mapClient(c))
          touch('client', id, 'set')
          commit()
        }
      },
      () => undefined,
    ).finally(() => {
      clientFill.running--
      pumpClientFill()
    })
  }
}

/** Client stub from a quote row, so lists show the name before the full record is loaded. */
function stubClient(q: ApiQuoteListItem): Client {
  return {
    id: q.client_id,
    first: q.client_first_name ?? '',
    last: q.client_last_name ?? '',
    company: q.client_organization ?? undefined,
    phone: '',
    email: '',
    no: '',
    street: '',
    city: q.site_city ?? '',
    postal: '',
    since: '',
    tags: [],
    source: '',
    lifetime: 0,
    quotes: 0,
    lastActivity: q.quote_date,
    consentSms: false,
    type: 'Résidentiel',
    language: 'fr',
    companyId: companySlug(q.company_id),
    partial: true,
  }
}

// ── Catalogues (per company, loaded on demand) ───────────────────────────────
const catalogues = new Map<CompanyId, Promise<ApiCatalogue>>()
/** The company's catalogue (scope clauses, expertises, warranties, cost items, add-ons, templates). */
export function loadCatalogue(slug: CompanyId): Promise<ApiCatalogue> {
  const uuid = companyUuid(slug)
  if (!uuid) return Promise.reject(new Error('Compagnie inconnue.'))
  let p = catalogues.get(slug)
  if (!p) {
    p = api.getCatalogue(uuid)
    p.catch(() => catalogues.delete(slug))
    catalogues.set(slug, p)
  }
  return p
}

/** Forget a company's cached catalogue (after an edit in Paramètres › Catalogue); quote screens re-read it. */
export function invalidateCatalogue(slug: CompanyId) {
  catalogues.delete(slug)
}

// ── Paramètres: keep the app-wide reference data in step after an edit ──────
/** After PATCH /companies/:id/settings (or a logo change): names, phone, licence, prefix and tax rates everywhere. */
export function applyCompanySettings(c: ApiCompany | ApiCompanySettings) {
  const i = REF.companies.findIndex((x) => x.id === c.id)
  if (i >= 0) REF.companies[i] = { ...REF.companies[i], ...pickCompany(c) }
  const ui = COMPANIES.find((x) => x.id === c.slug)
  if (ui) Object.assign(ui, { name: c.name, phone: formatPhone(c.phone) || c.phone || '', rbq: c.rbq_number ?? '', code: c.quote_prefix ?? '' })
  if (c.slug in NUMBERING) NUMBERING[c.slug as CompanyId].prefix = c.quote_prefix ?? ''
  commit()
}
function pickCompany(c: ApiCompany): ApiCompany {
  const { id, slug, name, legal_name, quote_prefix, payment_terms, phone, website, civic_number, street, city, postal_code, province_code,
    rbq_number, neq, gst_number, qst_number, gst_rate, qst_rate, brand_color, logo_file_id } = c
  return { id, slug, name, legal_name, quote_prefix, payment_terms, phone, website, civic_number, street, city, postal_code, province_code,
    rbq_number, neq, gst_number, qst_number, gst_rate, qst_rate, brand_color, logo_file_id }
}

/** Re-read the active lead sources (the pickers of leads and quotes) after an edit in Paramètres › Sources. */
export async function refreshLeadSources() {
  const sources = await api.listLeadSources()
  REF.sources = sources
  LEAD_SOURCES.splice(0, LEAD_SOURCES.length, ...sources.map((s) => ({ id: s.id, name: s.name, active: true, kind: 'manuel' as const })))
  commit()
  return sources
}

/** Re-read a company's active work types (the « Type de travaux » pickers) after an edit in Paramètres › Catalogue. */
export async function refreshWorkTypes(slug: CompanyId) {
  const uuid = companyUuid(slug)
  if (!uuid) return []
  const types = await api.listWorkTypes(uuid)
  REF.workTypes.set(slug, types)
  WORK_TYPES[slug] = types.map((w) => w.name)
  commit()
  return types
}

// ── Hydration ────────────────────────────────────────────────────────────────
/**
 * Loading strategy (large accounts: tens of thousands of leads and quotes).
 * - At sign-in only the reference data is read (companies, sources, work types, reps).
 * - Each screen reads the page of the list it shows, with its filters (data/remote-list); « page suivante » reads the
 *   next one. Nothing reads a whole list unless asked (CSV export).
 * - Every row read is kept in memory and saved on this device (IndexedDB, per user, the latest rows), so a screen
 *   shows its rows at once on the next visit and reads them again in the background.
 */
/** 3: the cache of rows read by the screens (no longer every row): older, complete copies are dropped. */
const SNAPSHOT_VERSION = 3
/** Rows kept in the saved copy, per kind (the most recently read). */
const SNAPSHOT_ROWS = 5000

interface Reference {
  companies: ApiCompany[]
  sources: ApiLeadSource[]
  perCompany: { slug: CompanyId; types: ApiWorkType[]; reps: ApiRepresentative[] }[]
}
interface Snapshot extends Reference {
  v: number
  userId: Uuid
  savedAt: number
  complete: boolean
  people: Rep[]
  clients: Client[]
  quotes: QuoteRecord[]
  leads: Lead[]
  /** Appointments booked on this device (the agenda has no API yet), with their real date. */
  appointments?: (Appointment & { iso: string })[]
  truncated: typeof REF.truncated
}

/** Bumped on every hydrate / sign-out: a background load for an older session stops writing. */
let epoch = 0
const snapshotKey = (userId: Uuid) => `${API_URL}|${userId}`

async function fetchReference(me: MeResponse): Promise<Reference> {
  const [companies, sources] = await Promise.all([api.listCompanies(), api.listLeadSources()])
  const known = companies.filter((c) => KNOWN_SLUGS.includes(c.slug as CompanyId))
  const mine = known.filter((c) => !isHiddenCompany(c.slug) && me.memberships.some((m) => m.company_id === c.id))
  const perCompany = await Promise.all(
    mine.map(async (c) => {
      const [types, reps] = await Promise.all([api.listWorkTypes(c.id), api.listRepresentatives(c.id)])
      return { slug: c.slug as CompanyId, types, reps }
    }),
  )
  return { companies: known, sources, perCompany }
}

/** Companies, sources, work types, reps and the signed-in user into the UI collections. */
function applyReference(me: MeResponse, ref: Reference) {
  REF.me = me
  REF.companies = ref.companies.filter((c) => !isHiddenCompany(c.slug))
  REF.hiddenIds = new Set(ref.companies.filter((c) => isHiddenCompany(c.slug)).map((c) => c.id))
  REF.uuidBySlug.clear()
  REF.slugByUuid.clear()
  for (const c of REF.companies) {
    REF.uuidBySlug.set(c.slug as CompanyId, c.id)
    REF.slugByUuid.set(c.id, c.slug as CompanyId)
  }
  REF.sources = ref.sources

  // Companies: names, phone, licence and quote prefix from the database (colours stay the UI's).
  for (const c of REF.companies) {
    const ui = COMPANIES.find((x) => x.id === c.slug)
    if (ui) Object.assign(ui, { name: c.name, phone: formatPhone(c.phone) || c.phone || '', rbq: c.rbq_number ?? '', code: c.quote_prefix ?? '' })
    NUMBERING[c.slug as CompanyId].prefix = c.quote_prefix ?? ''
  }

  // Work types and sales reps of each of the user's companies. People already seen on rows are kept.
  REF.workTypes.clear()
  REF.reps.clear()
  for (const { slug, types, reps } of ref.perCompany) {
    REF.workTypes.set(slug, types)
    REF.reps.set(slug, reps)
    WORK_TYPES[slug] = types.map((w) => w.name)
    for (const r of reps) {
      ensureRep(r.id, r.first_name, r.last_name, slug)
      const rep = REPS.find((x) => x.id === r.id)!
      rep.role = ROLE_FR[r.role] ?? ''
    }
  }
  for (const slug of KNOWN_SLUGS) if (!REF.workTypes.has(slug)) WORK_TYPES[slug] = []

  // The signed-in user (ME): greeting, "my" rows, notes and messages authored by them.
  const u = me.user
  ensureRep(u.id, u.first_name, u.last_name, me.memberships.length === 1 ? (me.memberships[0].slug as CompanyId) : 'all')
  const meRep = REPS.find((r) => r.id === u.id) as Rep
  meRep.phone = formatPhone(u.phone)
  Object.assign(ME, { ...meRep })

  // Lead sources, refusal reasons and statuses follow the API.
  replaceAll(LEAD_SOURCES, ref.sources.map((s) => ({ id: s.id, name: s.name, active: true, kind: 'manuel' as const })))
  replaceAll(REFUSAL_REASONS, REFUSAL_CHOICES)
  // Each company's refusal reasons (its own names): read in the background; quote rows are relabelled when they arrive.
  for (const c of REF.companies) loadRefusalReasons(c.id).catch(() => undefined)
}

// A company's refusal reasons arrived or were edited: rows refused with one of them show its current name.
onRefusalReasons((uuid) => {
  const slug = companySlug(uuid)
  let changed = false
  for (const q of QUOTES as QuoteRecord[]) {
    if (q.company !== slug || !q.refusalReasonKey) continue
    const label = refusalLabel(uuid, q.refusalReasonKey)
    if (label && label !== q.refusalReason) {
      q.refusalReason = label
      changed = true
    }
  }
  if (changed) commit()
})

function restoreSnapshot(me: MeResponse, snap: Snapshot) {
  REPS.splice(0, REPS.length)
  for (const p of snap.people) REPS.push({ ...p })
  applyReference(me, snap)
  replaceAll(CLIENTS, snap.clients.filter((c) => !isHiddenCompany(c.companyId)))
  replaceAll(QUOTES as QuoteRecord[], snap.quotes.filter((q) => !isHiddenCompany(q.company)))
  // The relative « reçu il y a… » label follows the clock: computed on read again.
  for (const l of snap.leads) {
    const at = (l as Lead & { receivedAt?: string }).receivedAt
    if (at) Object.defineProperty(l, 'ago', { get: () => agoLabel(at), enumerable: true, configurable: true })
  }
  replaceAll(LEADS, snap.leads.filter((l) => !isHiddenCompany(l.company)))
  // The agenda is not restored: it comes from the server (reloadAgenda), a saved copy would race it.
}

/** Reference data (companies, sources, work types, reps) read again in the background over the saved copy. */
async function refreshInBackground(me: MeResponse, epochAtStart: number) {
  try {
    const ref = await fetchReference(me)
    if (epoch !== epochAtStart) return
    // People are rebuilt from the fresh data (reps of the companies, the user, the people on cached rows), so someone
    // removed on the server, or left in an older saved copy, does not linger in the pickers.
    const onRows = REPS.filter((r) => QUOTES.some((q) => q.repId === r.id) || LEADS.some((l) => l.repId === r.id))
    REPS.splice(0, REPS.length, ...onRows)
    applyReference(me, ref)
    REF.sync = { state: 'idle', loaded: 0 }
    commit()
    void saveSnapshot()
  } catch (e) {
    if (epoch !== epochAtStart) return
    console.warn('Background refresh failed', e)
    REF.sync = { state: 'error', loaded: 0 }
    commit()
  }
}

/**
 * Load the reference data for the signed-in user. The lists (clients, quotes, leads) are not downloaded: each screen
 * reads the page it shows (data/remote-list) and every row read is kept in the cache, saved on this device.
 */
export async function hydrate(me: MeResponse) {
  const mine = ++epoch
  touched.clear()
  clearLists()
  clearLeadStages()
  clearQuoteStatuses()
  REF.me = me
  // No backend yet for conversations: start empty rather than show demo people. The agenda (visits, absences,
  // work days) comes from GET /appointments, week by week, in the background.
  THREADS.splice(0, THREADS.length)
  resetAgenda()
  catalogues.clear()
  // After the companies are known (an appointment's company slug comes from them).
  const loadAgenda = () => void reloadAgenda().catch((e) => console.warn('Loading the agenda failed', e))

  const snap = await readSnapshot<Snapshot>(snapshotKey(me.user.id))
  if (mine !== epoch) return
  if (snap && snap.v === SNAPSHOT_VERSION && snap.userId === me.user.id) {
    try {
      restoreSnapshot(me, snap)
      loadAgenda()
      REF.sync = { state: 'refreshing', loaded: 0 }
      commit()
      void refreshInBackground(me, mine)
      return
    } catch (e) {
      console.warn('Saved data unreadable, loading from the server', e)
    }
  }

  // First load on this device: an empty cache, filled by the screens.
  REPS.splice(0, REPS.length)
  CLIENTS.splice(0, CLIENTS.length)
  clientFill.queued.clear()
  resetRefusalReasons()
  pendingFill.length = 0
  QUOTES.splice(0, QUOTES.length)
  LEADS.splice(0, LEADS.length)
  const ref = await fetchReference(me)
  if (mine !== epoch) return
  applyReference(me, ref)
  loadAgenda()
  REF.sync = { state: 'idle', loaded: 0 }
  commit()
  void saveSnapshot()
}

/** Retry the background refresh after it failed (the « Réessayer » of the sync indicator). */
export function retrySync() {
  const me = REF.me
  if (!me) return
  REF.sync = { state: 'refreshing', loaded: 0 }
  commit()
  void refreshInBackground(me, epoch)
}

// ── Saving the snapshot ─────────────────────────────────────────────────────
let saveTimer: number | undefined
async function saveSnapshot(complete?: boolean) {
  const me = REF.me
  if (!API_MODE || !me) return
  // A first load still streaming is not saved as complete; edits made meanwhile are saved with the final copy.
  if (REF.sync.state === 'loading' && !complete) return
  const snap: Snapshot = {
    v: SNAPSHOT_VERSION,
    userId: me.user.id,
    savedAt: Date.now(),
    complete: REF.sync.state !== 'loading',
    companies: REF.companies,
    sources: REF.sources,
    perCompany: [...REF.workTypes.keys()].map((slug) => ({ slug, types: REF.workTypes.get(slug) ?? [], reps: REF.reps.get(slug) ?? [] })),
    people: REPS,
    clients: CLIENTS.slice(-SNAPSHOT_ROWS),
    quotes: (QUOTES as QuoteRecord[]).slice(-SNAPSHOT_ROWS),
    leads: LEADS.slice(-SNAPSHOT_ROWS),
    truncated: REF.truncated,
  }
  await writeSnapshot(snapshotKey(me.user.id), snap)
}
// Every change (an edit, a status, a new lead…) is saved a moment later, so a page reload shows it at once.
onCommit(() => {
  if (!API_MODE || !REF.me || REF.sync.state === 'loading') return
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void saveSnapshot(), 2000)
})

/** Sign-out: forget everything loaded for the previous user, on screen and on this device. */
export function resetData() {
  epoch++
  touched.clear()
  window.clearTimeout(saveTimer)
  REF.me = null
  REF.sync = { state: 'idle', loaded: 0 }
  CLIENTS.splice(0, CLIENTS.length)
  clientFill.queued.clear()
  resetRefusalReasons()
  pendingFill.length = 0
  QUOTES.splice(0, QUOTES.length)
  LEADS.splice(0, LEADS.length)
  THREADS.splice(0, THREADS.length)
  resetAgenda()
  catalogues.clear()
  clearLists()
  clearLeadStages()
  clearQuoteStatuses()
  void clearSnapshots()
  commit()
}

/** Re-read a company's representatives (after an invitation or a role change in Paramètres → Utilisateurs). */
export async function refreshReps(slug: CompanyId) {
  const uuid = companyUuid(slug)
  if (!uuid) return
  const reps = await api.listRepresentatives(uuid)
  REF.reps.set(slug, reps)
  for (const r of reps) {
    ensureRep(r.id, r.first_name, r.last_name, slug)
    const rep = REPS.find((x) => x.id === r.id)!
    rep.role = ROLE_FR[r.role] ?? ''
  }
  commit()
}

/** Re-read one client (record + its quotes) from the server. */
export async function refreshClient(id: Uuid) {
  const c = await api.getClient(id)
  cacheClient(c)
  return c
}

/** Re-read one quote from the server and update the list row. */
export async function refreshQuote(id: Uuid) {
  const q = await api.getQuote(id)
  return { quote: q, record: cacheQuote(q) }
}

/** Search the server for clients (lists show the cached ones; this finds the others). */
export async function searchClients(search: string, opts: { company?: CompanyId } = {}) {
  const page = await api.listClients({ search, company: companyUuid(opts.company), limit: 50 })
  const mapped = page.items.map(mapClient)
  for (const c of mapped) upsert(CLIENTS, c, false)
  commit()
  return mapped
}
