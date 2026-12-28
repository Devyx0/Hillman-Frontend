/**
 * One function per route of the Hillman Centrale API (openapi.json, Phase 1). Bodies and responses are the
 * backend's shapes (see ./types); screens go through the store / sync layer, which maps them to the UI's shapes.
 */
import { http, request } from './http'
import type {
  Decimal, ApiPaymentSchedule, PaymentScheduleBody, PaymentStep, ApiPaymentSummary, PaymentBody, ApiActualProfit, CostEntryBody, ApiQuoteAttachment,
  ApiLeadStage,
  ApiQuoteStatusSetting,
  ApiCatalogue, ApiClient, ApiClientDetail, ApiCompany, ApiConsents, ApiOptOut, ConsentChannel, ApiDocument, ApiGroupSummary, ApiPipelineSummary, ApiLead, ApiLeadDetail,
  ApiLeadSource, ApiQuote, ApiQuoteListItem, ApiRepresentative, ApiSavedConsent, ApiWorkType, ApiAuditEntry, AuditAction, AuditTable,
  ApiCompanyUser, ApiMyProfile, ApiCompanySettings, UpdateCompanySettingsBody, UpdateCompanySendingBody, QuoteNumbering, CatalogueEntityKey, ApplyMarginResult,
  ApiQuoteTemplate, QuoteTemplateBody, ApiAppointment, AppointmentBody, AppointmentStatus, ClientNotification, ScheduleConflict, ApiCalendarConnections, ApiCalendarConnection, ApiCalendarBusyTime, CalendarProviderName, AppointmentType, ApiMessageTemplate, MessageTemplateBody, MessageChannel, MessagePurpose, ApiFollowUpStep, FollowUpStepBody, ApiIntakeKey, ApiNote, ConvertLeadBody, ConvertLeadResult, DuplicateMatch, InviteUserBody, NoteSubject, UpdateMeBody,
  ClientFields, ClientType, CreateConsentBody, CreateLeadBody, DownloadLink, ExpertiseStatus, IntakeLeadBody, LeadStage,
  ManualQuoteStatus, MeResponse, Page, QuoteStatus, ApiRefusalReason, UpdateLeadBody, UpdateQuoteBody, Uuid,
  SendQuoteBody, SendQuoteResult, ApiConversation, ApiConversationMessage, ApiQuoteFollowUps,
} from './types'

const enc = encodeURIComponent

// ── Quote sending and follow-ups (B5, B7) ────────────────────────────────────
/** Sends the stored client PDF by e-mail and/or SMS: 201 sent, 202 pending (a provider did not answer). */
export const sendQuote = (id: Uuid, body: SendQuoteBody) => http.post<SendQuoteResult>(`/quotes/${enc(id)}/send`, body)
export const quoteFollowUps = (id: Uuid) => http.get<ApiQuoteFollowUps>(`/quotes/${enc(id)}/follow-ups`)
/** « Arrêter les relances » */
export const stopQuoteFollowUps = (id: Uuid) => http.post<ApiQuoteFollowUps>(`/quotes/${enc(id)}/follow-ups/stop`)

// ── SMS conversations (B5, B8) ───────────────────────────────────────────────
export const listConversations = (q: { company?: Uuid; unread?: boolean; client_id?: Uuid; lead_id?: Uuid; cursor?: string; limit?: number } = {}) =>
  http.get<Page<ApiConversation>>('/conversations', q)
/** The thread of a client or a lead, created on first use. */
export const openConversation = (contact: { client_id: Uuid } | { lead_id: Uuid }) => http.post<ApiConversation>('/conversations', contact)
export const getConversation = (id: Uuid) => http.get<ApiConversation>(`/conversations/${enc(id)}`)
/** Newest first. */
export const listConversationMessages = (id: Uuid, q: { cursor?: string; limit?: number } = {}) =>
  http.get<Page<ApiConversationMessage>>(`/conversations/${enc(id)}/messages`, q)
/** 201 sent (or stored failed), 202 still « scheduled » (Twilio did not answer: do not resend). */
export const sendConversationSms = (id: Uuid, body: string, scheduledFor?: string) =>
  http.post<ApiConversationMessage>(`/conversations/${enc(id)}/messages`, scheduledFor ? { body, scheduled_for: scheduledFor } : { body })
/** Cancels a scheduled SMS while it is still waiting (409 NOT_SCHEDULED once it has left). */
export const cancelScheduledSms = (id: Uuid, messageId: Uuid) => http.del<ApiConversationMessage>(`/conversations/${enc(id)}/messages/${enc(messageId)}`)
export const markConversationRead = (id: Uuid) => http.post<void>(`/conversations/${enc(id)}/read`)

// ── Reference data ───────────────────────────────────────────────────────────
export const getMe = () => http.get<MeResponse>('/me')
export const listCompanies = () => http.get<ApiCompany[]>('/companies')
/** My profile: name, phone, agenda colour (the password goes through Supabase Auth). */
export const updateMe = (body: UpdateMeBody) => http.patch<ApiMyProfile>('/me', body)
/** includeInactive: Paramètres also lists the deactivated ones. */
export const listWorkTypes = (companyId: Uuid, includeInactive = false) =>
  http.get<ApiWorkType[]>(`/companies/${enc(companyId)}/work-types`, includeInactive ? { include_inactive: true } : undefined)
export const listRepresentatives = (companyId: Uuid) => http.get<ApiRepresentative[]>(`/companies/${enc(companyId)}/representatives`)
/** Active sources in display order; includeInactive (Paramètres) also returns the deactivated ones. */
export const listLeadSources = (includeInactive = false) => http.get<ApiLeadSource[]>('/lead-sources', includeInactive ? { include_inactive: true } : undefined)
/** includeInactive (Paramètres › Catalogue): also the deactivated rows. Every row has is_active. */
export const getCatalogue = (companyId: Uuid, includeInactive = false) =>
  http.get<ApiCatalogue>(`/companies/${enc(companyId)}/catalogue`, includeInactive ? { include_inactive: true } : undefined)

// ── Clients ──────────────────────────────────────────────────────────────────
export const createClient = (body: ClientFields & { company_id?: Uuid; force?: boolean }) => http.post<ApiClient>('/clients', body)
export const listClients = (q: { company?: Uuid; type?: ClientType; search?: string; cursor?: string; limit?: number } = {}) =>
  http.get<Page<ApiClient>>('/clients', q)
export const getClient = (id: Uuid) => http.get<ApiClientDetail>(`/clients/${enc(id)}`)
export const updateClient = (id: Uuid, body: ClientFields) => http.patch<ApiClient>(`/clients/${enc(id)}`, body)
export const deleteClient = (id: Uuid) => http.del(`/clients/${enc(id)}`)

// ── Leads ────────────────────────────────────────────────────────────────────
export const createLead = (body: CreateLeadBody) => http.post<ApiLead>('/leads', body)
export const listLeads = (
  /** leads_only: the leads board, without the leads a quote drives (quote_created … refused: they are on the quotes board). */
  q: { company?: Uuid; stage?: LeadStage; source?: Uuid; rep?: Uuid; unassigned?: boolean; leads_only?: boolean; search?: string; cursor?: string; limit?: number } = {},
) => http.get<Page<ApiLead>>('/leads', q)
export const getLead = (id: Uuid) => http.get<ApiLeadDetail>(`/leads/${enc(id)}`)
export const updateLead = (id: Uuid, body: UpdateLeadBody) => http.patch<ApiLead>(`/leads/${enc(id)}`, body)
export const deleteLead = (id: Uuid) => http.del(`/leads/${enc(id)}`)
/** « Clients existants qui correspondent au lead »: same phone or e-mail, in the lead's company. */
export const leadClientMatches = (id: Uuid) => http.get<DuplicateMatch[]>(`/leads/${enc(id)}/client-matches`)
/** « Créer la soumission » from a lead: client (existing or new), quote, template and lead → converted, in one transaction. */
export const convertLead = (id: Uuid, body: ConvertLeadBody) => http.post<ConvertLeadResult>(`/leads/${enc(id)}/convert`, body)

/**
 * Automatic intake (websites, ad platforms, phone agent). No user token: the `X-Intake-Key` decides company and
 * source. Always answers 202 `{ received: true }` (also for duplicates and spam). Not used by staff screens.
 */
export const intakeLead = (intakeKey: string, body: IntakeLeadBody) =>
  request<{ received: true }>('POST', '/intake/leads', { body, anonymous: true, headers: { 'X-Intake-Key': intakeKey } })

// ── Quotes ───────────────────────────────────────────────────────────────────
export const createQuote = (body: { company_id: Uuid; client_id: Uuid; work_type_id: Uuid; source_id: Uuid; assigned_user_id?: Uuid; work_summary?: string | null }) =>
  http.post<ApiQuote>('/quotes', body)
export const listQuotes = (
  /** status: one status, or several separated by commas (to_call_back,reminder_email_sent). */
  q: { company?: Uuid; status?: QuoteStatus | string; rep?: Uuid; search?: string; from?: string; to?: string; opened?: boolean; cursor?: string; limit?: number } = {},
) => http.get<Page<ApiQuoteListItem>>('/quotes', q)
export const getQuote = (id: Uuid) => http.get<ApiQuote>(`/quotes/${enc(id)}`)
export const updateQuote = (id: Uuid, body: UpdateQuoteBody) => http.patch<ApiQuote>(`/quotes/${enc(id)}`, body)
export const deleteQuote = (id: Uuid) => http.del(`/quotes/${enc(id)}`)
export const changeQuoteStatus = (id: Uuid, status: ManualQuoteStatus) => http.patch<ApiQuote>(`/quotes/${enc(id)}/status`, { status })
/** Accepted at the office. With signer_name + signature_png (PNG data URL) the drawn signature is saved with the quote. */
export const acceptQuote = (id: Uuid, body: { signer_name?: string; signature_png?: string; consent_text?: string; in_person?: boolean } = {}) =>
  http.post<ApiQuote>(`/quotes/${enc(id)}/accept`, body)
/** reason: a key of the company's refusal reasons (GET /companies/:id/refusal-reasons). */
export const refuseQuote = (id: Uuid, body: { reason: string; comment?: string | null }) =>
  http.post<ApiQuote>(`/quotes/${enc(id)}/refuse`, body)
export const duplicateQuote = (id: Uuid, body: { as_version?: boolean; variant_label?: string | null } = {}) =>
  http.post<ApiQuote>(`/quotes/${enc(id)}/duplicate`, body)
export const priceFromTotal = (id: Uuid, total: string) => http.post<ApiQuote>(`/quotes/${enc(id)}/price-from-total`, { total })
export const applyTemplate = (id: Uuid, templateId: Uuid) => http.post<ApiQuote>(`/quotes/${enc(id)}/apply-template`, { template_id: templateId })

// ── Quote tabs ───────────────────────────────────────────────────────────────
export const setObligations = (id: Uuid, body: Record<string, unknown>) => http.put<ApiQuote>(`/quotes/${enc(id)}/obligations`, body)

export const addScopeItem = (id: Uuid, body: { scope_item_id: Uuid } | { section_title: string; text: string }) =>
  http.post<ApiQuote>(`/quotes/${enc(id)}/scope-items`, body)
export const editScopeItem = (id: Uuid, itemId: Uuid, body: { section_title?: string; text?: string }) =>
  http.patch<ApiQuote>(`/quotes/${enc(id)}/scope-items/${enc(itemId)}`, body)
export const removeScopeItem = (id: Uuid, itemId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/scope-items/${enc(itemId)}`)
export const reorderScopeItems = (id: Uuid, ids: Uuid[]) => http.put<ApiQuote>(`/quotes/${enc(id)}/scope-items/order`, { ids })

export const setExpertise = (id: Uuid, expertiseItemId: Uuid, body: { status: ExpertiseStatus; note?: string | null }) =>
  http.put<ApiQuote>(`/quotes/${enc(id)}/expertise-items/${enc(expertiseItemId)}`, body)
export const removeExpertise = (id: Uuid, expertiseItemId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/expertise-items/${enc(expertiseItemId)}`)

export const setWarranty = (id: Uuid, groupId: Uuid, body: { warranty_option_id: Uuid } | { custom_text: string }) =>
  http.put<ApiQuote>(`/quotes/${enc(id)}/warranties/${enc(groupId)}`, body)
export const clearWarranty = (id: Uuid, groupId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/warranties/${enc(groupId)}`)

export const addCostLine = (id: Uuid, body: { cost_item_id: Uuid; quantity: string }) => http.post<ApiQuote>(`/quotes/${enc(id)}/cost-lines`, body)
export const editCostLine = (id: Uuid, lineId: Uuid, quantity: string) => http.patch<ApiQuote>(`/quotes/${enc(id)}/cost-lines/${enc(lineId)}`, { quantity })
export const removeCostLine = (id: Uuid, lineId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/cost-lines/${enc(lineId)}`)

export const addAddon = (id: Uuid, body: { addon_preset_id: Uuid; is_included?: boolean } | { description: string; amount: string; is_included?: boolean }) =>
  http.post<ApiQuote>(`/quotes/${enc(id)}/addons`, body)
export const editAddon = (id: Uuid, addonId: Uuid, body: { description?: string; amount?: string; is_included?: boolean }) =>
  http.patch<ApiQuote>(`/quotes/${enc(id)}/addons/${enc(addonId)}`, body)
export const removeAddon = (id: Uuid, addonId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/addons/${enc(addonId)}`)

// ── Photos ───────────────────────────────────────────────────────────────────
/** Multipart upload: JPEG, PNG, WebP or HEIC, 15 MB max. */
export function uploadPhoto(id: Uuid, file: Blob, opts: { filename?: string; title?: string | null; note?: string | null } = {}) {
  const form = new FormData()
  // Text fields before the file: the server reads the fields that precede the file part.
  if (opts.title) form.append('title', opts.title)
  if (opts.note) form.append('note', opts.note)
  form.append('file', file, opts.filename ?? (file instanceof File ? file.name : 'photo.jpg'))
  return request<ApiQuote>('POST', `/quotes/${enc(id)}/photos`, { body: form })
}
export const updatePhoto = (id: Uuid, photoId: Uuid, body: { title?: string | null; note?: string | null; is_primary?: boolean; annotation_data?: unknown }) =>
  http.patch<ApiQuote>(`/quotes/${enc(id)}/photos/${enc(photoId)}`, body)
/** The photo with its drawing as the app renders it (QA #9): printed on the PDF in place of the plain photo. */
export function uploadAnnotatedImage(id: Uuid, photoId: Uuid, image: Blob) {
  const form = new FormData()
  form.append('file', image, image.type === 'image/png' ? 'annotation.png' : 'annotation.jpg')
  return request<ApiQuote>('PUT', `/quotes/${enc(id)}/photos/${enc(photoId)}/annotated-image`, { body: form })
}
export const removePhoto = (id: Uuid, photoId: Uuid) => http.del<ApiQuote>(`/quotes/${enc(id)}/photos/${enc(photoId)}`)

// ── Documents (PDF) ──────────────────────────────────────────────────────────
export type DocumentOptions = { kind: 'client_quote' | 'quantity_list'; include_costs?: boolean; include_work_prices?: boolean }
/**
 * The printable page of a quote (self-contained HTML: logo and photos embedded, Letter page set in CSS). The frontend
 * prints it to PDF. quantity_list takes no include_* option (400); include_costs is admin / coordination only (403).
 */
export const documentHtml = (id: Uuid, o: DocumentOptions) =>
  request<string>('GET', `/quotes/${enc(id)}/documents/html`, {
    query: o.kind === 'client_quote' ? { kind: o.kind, include_costs: !!o.include_costs, include_work_prices: !!o.include_work_prices } : { kind: o.kind },
  }).then(withDocumentStyles)

/**
 * Layout fixes laid over the server's template (the backend is not changed): the « Prix » totals table spans the
 * whole page width with a divider under each line, like the other tables. Added last in <head> so it wins.
 */
const DOCUMENT_STYLES = `<style data-hc-overrides>
  .totals { width: 100% !important; margin-left: 0 !important; }
  .totals td { border-bottom: 1px solid #d9d9d9 !important; padding: 4px 6px !important; }
  .totals tr.grand td { border-bottom: none !important; }
</style>`
export function withDocumentStyles(html: string) {
  if (typeof html !== 'string') return html
  return html.includes('</head>') ? html.replace('</head>', `${DOCUMENT_STYLES}</head>`) : DOCUMENT_STYLES + html
}
/**
 * Store the PDF the frontend printed (multipart, 25 MB max) with the same options; the server keeps its own HTML copy
 * next to it. The text fields go BEFORE the file (fields after the file are ignored).
 */
export function uploadDocument(id: Uuid, o: DocumentOptions, pdf: Blob) {
  const form = new FormData()
  form.append('kind', o.kind)
  form.append('include_costs', String(o.kind === 'client_quote' && !!o.include_costs))
  form.append('include_work_prices', String(o.kind === 'client_quote' && !!o.include_work_prices))
  form.append('file', pdf, `${o.kind}.pdf`)
  return request<{ document: ApiDocument } & DownloadLink>('POST', `/quotes/${enc(id)}/documents`, { body: form })
}
export const listDocuments = (id: Uuid) => http.get<ApiDocument[]>(`/quotes/${enc(id)}/documents`)
/** Signed link to the stored PDF, or (file=html) to the server's HTML copy (served as plain text: fetch and show it). */
export const downloadDocument = (documentId: Uuid, file: 'pdf' | 'html' = 'pdf') => http.get<DownloadLink>(`/documents/${enc(documentId)}/download`, { file })

// ── Agenda (appointments) ────────────────────────────────────────────────────
/** from / to: ISO with offset, 93 days max (required unless quote, client or lead). Cancelled ones only with status=cancelled. */
export const listAppointments = (
  q: { from?: string; to?: string; kind?: 'visit' | 'work_day'; company?: Uuid; rep?: Uuid; type?: AppointmentType; status?: AppointmentStatus; quote?: Uuid; client?: Uuid; lead?: Uuid; crew?: string },
) => http.get<ApiAppointment[]>('/appointments', q)
/** The crews named on the company's work days (crew_label, free text), most recently used first. */
export const listCrews = (companyId: Uuid) => http.get<{ name: string; work_days: number; last_work_day_at: string }[]>(`/companies/${enc(companyId)}/crews`)
export const getAppointment = (id: Uuid) => http.get<ApiAppointment>(`/appointments/${enc(id)}`)
/** 409 SCHEDULE_CONFLICT (details.conflicts) when the rep is busy: resend with force: true to book anyway. */
export const createAppointment = (body: AppointmentBody & { type: AppointmentType; starts_at: string; ends_at: string }) => http.post<ApiAppointment>('/appointments', body)
/** To cancel: { status: 'cancelled' }. */
export const updateAppointment = (id: Uuid, body: AppointmentBody) =>
  http.patch<ApiAppointment & { client_notification?: ClientNotification }>(`/appointments/${enc(id)}`, body)
// ── Calendar sync ────────────────────────────────────────────────────────────
// The app offers Google Calendar only: anything else the server lists is left out.
export const listCalendarConnections = (userId?: Uuid) =>
  http.get<ApiCalendarConnections>('/calendar-connections', userId ? { user_id: userId } : undefined).then((d) => ({
    providers: d.providers.filter((p) => p === 'google'),
    connections: d.connections.filter((c) => c.provider === 'google'),
  }))
/** The provider's consent page: open it (the provider sends the user back with ?calendar=pending&pending=…). */
export const authorizeCalendar = (provider: CalendarProviderName) => http.post<{ url: string }>(`/calendar-connections/${provider}/authorize`, {})
export const confirmCalendar = (pending: string) => http.post<ApiCalendarConnection>('/calendar-connections/confirm', { pending })
export const syncCalendarConnection = (id: Uuid) => http.post<ApiCalendarConnection>(`/calendar-connections/${enc(id)}/sync`, {})
export const deleteCalendarConnection = (id: Uuid) => http.del(`/calendar-connections/${enc(id)}`)
/** 93 days at most; without user_id, every agenda the caller sees. */
export const listCalendarBusyTimes = (q: { from: string; to: string; user_id?: Uuid }) =>
  http.get<ApiCalendarBusyTime[]>('/calendar-busy-times', q).then((list) => list.filter((b) => b.provider === 'google'))
/** What a booking over [starts_at, ends_at) would clash with (31 days at most); same check as the 409. */
export const appointmentConflicts = (q: { user_id?: Uuid; starts_at: string; ends_at: string; exclude_id?: Uuid }) =>
  http.get<{ conflicts: ScheduleConflict[] }>('/appointments/conflicts', q)
/** Only for entries made by mistake; cancel otherwise. */
export const deleteAppointment = (id: Uuid) => http.del(`/appointments/${enc(id)}`)

// ── Consents (Loi 25 / CASL) ─────────────────────────────────────────────────
export const listConsents = (clientId: Uuid) => http.get<ApiConsents>(`/clients/${enc(clientId)}/consents`)
export const recordConsent = (clientId: Uuid, body: CreateConsentBody) => http.post<ApiSavedConsent>(`/clients/${enc(clientId)}/consents`, body)
/** Paramètres › Suivis › Désabonnements: clients whose current consent is withdrawn, newest first. */
export const listOptOuts = (companyId: Uuid, channel?: ConsentChannel) =>
  http.get<ApiOptOut[]>(`/companies/${enc(companyId)}/opt-outs${channel ? `?channel=${channel}` : ''}`)

// ── Audit log (admin) ────────────────────────────────────────────────────────
export const listAuditLog = (
  q: { company?: Uuid; table?: AuditTable; record_id?: Uuid; action?: AuditAction; actor?: Uuid; from?: string; to?: string; include_values?: boolean; cursor?: string; limit?: number } = {},
) => http.get<Page<ApiAuditEntry>>('/audit-log', q)
export const quoteHistory = (id: Uuid, includeValues = false) =>
  http.get<{ quote_id: Uuid; items: ApiAuditEntry[] }>(`/quotes/${enc(id)}/history`, { include_values: includeValues })

// ── Group view (admin) ───────────────────────────────────────────────────────
/** Leads board counts (leads per stage, quotes per status) for what the caller can see; company / rep filter. */
export const pipelineSummary = (q: { company?: Uuid; rep?: Uuid; search?: string; from?: string; to?: string; opened?: boolean } = {}) => http.get<ApiPipelineSummary>('/pipeline/summary', q)
export const groupSummary = (q: { from?: string; to?: string } = {}) => http.get<ApiGroupSummary>('/group/summary', q)

// ── Notes (clients, leads, quotes) ───────────────────────────────────────────
const NOTE_PATH: Record<NoteSubject, string> = { client: 'clients', lead: 'leads', quote: 'quotes' }
/** Newest first, with the author's name. */
export const listNotes = (subject: NoteSubject, id: Uuid) => http.get<ApiNote[]>(`/${NOTE_PATH[subject]}/${enc(id)}/notes`)
export const createNote = (subject: NoteSubject, id: Uuid, body: string) => http.post<ApiNote>(`/${NOTE_PATH[subject]}/${enc(id)}/notes`, { body })
/** Author, or admin of the subject's company. */
export const updateNote = (noteId: Uuid, body: string) => http.patch<ApiNote>(`/notes/${enc(noteId)}`, { body })
/** Soft delete; author, or admin of the subject's company. */
export const deleteNote = (noteId: Uuid) => http.del(`/notes/${enc(noteId)}`)

// ── Users of a company (admin) ───────────────────────────────────────────────
export const listCompanyUsers = (companyId: Uuid) => http.get<ApiCompanyUser[]>(`/companies/${enc(companyId)}/users`)
/** Known e-mail: membership added without e-mail (invited=false). New e-mail: Supabase invitation (invited=true). */
export const inviteUser = (companyId: Uuid, body: InviteUserBody) =>
  http.post<ApiCompanyUser & { invited: boolean }>(`/companies/${enc(companyId)}/users/invite`, body)
/** Role or active state. The company keeps an active admin; an admin cannot demote or deactivate themselves (422). */
export const updateMembership = (companyId: Uuid, userId: Uuid, body: { role?: ApiCompanyUser['role']; is_active?: boolean }) =>
  http.patch<ApiCompanyUser>(`/companies/${enc(companyId)}/users/${enc(userId)}`, body)

// ── Paramètres › Compagnie ───────────────────────────────────────────────────
/** Every column of the company and its logo (signed URL). target_margin_pct: admin and coordination only. */
export const getCompanySettings = (companyId: Uuid) => http.get<ApiCompanySettings>(`/companies/${enc(companyId)}/settings`)
/** Admin of the company. Numbers are stored in their printed form; rates are percent strings. */
export const updateCompanySettings = (companyId: Uuid, body: UpdateCompanySettingsBody) =>
  http.patch<ApiCompanySettings>(`/companies/${enc(companyId)}/settings`, body)
/**
 * Sending setup (admin of the company): the SMS number (a number of the Twilio account, any North American format;
 * stored E.164) and the e-mail sender (domain verified in Resend). null clears one. 422 NUMBER_NOT_IN_ACCOUNT,
 * 409 NUMBER_IN_USE, 502 TWILIO_FAILED.
 */
export const updateCompanySending = (companyId: Uuid, body: UpdateCompanySendingBody) =>
  http.patch<ApiCompanySettings>(`/companies/${enc(companyId)}/sending`, body)
/** PNG, JPG or WebP, 2 MB max (no SVG). Admin of the company. */
export function uploadCompanyLogo(companyId: Uuid, file: Blob, filename?: string) {
  const form = new FormData()
  form.append('file', file, filename ?? (file instanceof File ? file.name : 'logo.png'))
  return request<ApiCompanySettings>('PUT', `/companies/${enc(companyId)}/logo`, { body: form })
}
export const removeCompanyLogo = (companyId: Uuid) => http.del<ApiCompanySettings>(`/companies/${enc(companyId)}/logo`)
/** Footer image printed at the bottom of quotes (PNG, JPG or WebP, 2 MB). */
export function uploadCompanyFooter(companyId: Uuid, file: Blob, filename?: string) {
  const form = new FormData()
  form.append('file', file, filename ?? (file instanceof File ? file.name : 'footer.png'))
  return request<ApiCompanySettings>('PUT', `/companies/${enc(companyId)}/footer`, { body: form })
}
export const removeCompanyFooter = (companyId: Uuid) => http.del<ApiCompanySettings>(`/companies/${enc(companyId)}/footer`)
/** One sequence for the group; each company prints its prefix before the number. */
export const getQuoteNumbering = () => http.get<QuoteNumbering>('/settings/quote-numbering')
/** Admin of every company; 422 when not above every number already used. */
export const setQuoteNumbering = (nextNumber: number) => http.put<QuoteNumbering>('/settings/quote-numbering', { next_number: nextNumber })

// ── Paramètres › Sources de leads (admin of every company) ───────────────────
export const createLeadSource = (body: { name: string; sort_order?: number; is_active?: boolean }) => http.post<ApiLeadSource>('/lead-sources', body)
export const updateLeadSource = (id: Uuid, body: { name?: string; sort_order?: number; is_active?: boolean }) =>
  http.patch<ApiLeadSource>(`/lead-sources/${enc(id)}`, body)
/** 409 IN_USE when leads, quotes or intake keys use it: deactivate it instead. */
export const deleteLeadSource = (id: Uuid) => http.del(`/lead-sources/${enc(id)}`)

// ── Paramètres › Statuts › Statuts de soumission (read: members; save: admin of the company) ──
/** Refusal reasons of the company in display order, inactive ones included (members). */
export const listRefusalReasons = (companyId: Uuid) => http.get<ApiRefusalReason[]>(`/companies/${enc(companyId)}/refusal-reasons`)
/** Admin. The whole list in order: no key = new reason; built-in reasons stay (turn them off); at least one active. */
export const saveRefusalReasons = (companyId: Uuid, reasons: { key?: string; label: string; active: boolean }[]) =>
  http.put<ApiRefusalReason[]>(`/companies/${enc(companyId)}/refusal-reasons`, { reasons })
export const listQuoteStatuses = (companyId: Uuid) => http.get<ApiQuoteStatusSetting[]>(`/companies/${enc(companyId)}/quote-statuses`)
/** The whole list in order, every status once. */
export const saveQuoteStatuses = (companyId: Uuid, statuses: { key: QuoteStatus; label: string; color: string; stops_follow_ups: boolean }[]) =>
  http.put<ApiQuoteStatusSetting[]>(`/companies/${enc(companyId)}/quote-statuses`, { statuses })

// ── Paramètres › Statuts › Étapes de lead (read: members; save / delete: admin of the company) ──
export const listLeadStages = (companyId: Uuid) => http.get<ApiLeadStage[]>(`/companies/${enc(companyId)}/lead-stages`)
/** The whole list in board order; a stage without key is added. Every existing stage must be sent. */
export const saveLeadStages = (companyId: Uuid, stages: { key?: string; label: string; color: string }[]) =>
  http.put<ApiLeadStage[]>(`/companies/${enc(companyId)}/lead-stages`, { stages })
/** A stage the company added; its leads move to `moveTo` first (required when it has leads). */
export const deleteLeadStage = (companyId: Uuid, key: string, moveTo?: string) =>
  http.del<{ moved_leads: number; stages: ApiLeadStage[] }>(`/companies/${enc(companyId)}/lead-stages/${enc(key)}${moveTo ? `?move_to=${enc(moveTo)}` : ''}`)

// ── Paramètres › Catalogue (edit: admin, coordination; delete: admin) ────────
/** Parent of each child entity: POST /<parent>/:id/<path>. */
const CATALOGUE_PARENT: Partial<Record<CatalogueEntityKey, { parent: CatalogueEntityKey; path: string }>> = {
  'scope-items': { parent: 'scope-sections', path: 'items' },
  'warranty-options': { parent: 'warranty-groups', path: 'options' },
  'cost-categories': { parent: 'cost-general-categories', path: 'categories' },
  'cost-items': { parent: 'cost-categories', path: 'items' },
}
/**
 * Add a catalogue row. `ownerId` is the company (work types, scope sections, expertise items, warranty groups,
 * general categories, add-ons) or the parent row (scope items → section, options → group, categories → general
 * category, cost items → category). Returns the created row.
 */
export function createCatalogueRow<T = Record<string, unknown>>(key: CatalogueEntityKey, ownerId: Uuid, body: Record<string, unknown>) {
  const p = CATALOGUE_PARENT[key]
  return http.post<T>(p ? `/${p.parent}/${enc(ownerId)}/${p.path}` : `/companies/${enc(ownerId)}/${key}`, body)
}
/** Only the fields sent change; is_active: false hides the row from new quotes. */
export const updateCatalogueRow = <T = Record<string, unknown>>(key: CatalogueEntityKey, id: Uuid, body: Record<string, unknown>) =>
  http.patch<T>(`/${key}/${enc(id)}`, body)
/** Admin. 409 IN_USE for rows quotes still use (work types, warranties, options): deactivate them instead. */
export const deleteCatalogueRow = (key: CatalogueEntityKey, id: Uuid) => http.del(`/${key}/${enc(id)}`)
/** sell = cost / (1 − margin %). Without categoryId: whole catalogue, and it becomes the company target margin. */
export const applyCatalogueMargin = (companyId: Uuid, marginPct: number, categoryId?: Uuid) =>
  http.post<ApplyMarginResult>(`/companies/${enc(companyId)}/catalogue/margin`, categoryId ? { margin_pct: marginPct, category_id: categoryId } : { margin_pct: marginPct })

// ── Paramètres › Modèles de soumission (read with the catalogue) ─────────────
export const createQuoteTemplate = (companyId: Uuid, body: QuoteTemplateBody & { name: string }) =>
  http.post<ApiQuoteTemplate>(`/companies/${enc(companyId)}/quote-templates`, body)
/** items, when sent, replaces every line. */
export const updateQuoteTemplate = (id: Uuid, body: QuoteTemplateBody) => http.patch<ApiQuoteTemplate>(`/quote-templates/${enc(id)}`, body)
/** Default name « <nom> (copie) ». */
export const duplicateQuoteTemplate = (id: Uuid, name?: string) => http.post<ApiQuoteTemplate>(`/quote-templates/${enc(id)}/duplicate`, name ? { name } : {})
/** Admin; quotes made from it are not affected. */
export const deleteQuoteTemplate = (id: Uuid) => http.del(`/quote-templates/${enc(id)}`)

// ── Paramètres › Modèles de messages ─────────────────────────────────────────
/** The company's templates plus the shared ones (company_id null); active only unless includeInactive. */
export const listMessageTemplates = (companyId: Uuid, q: { channel?: MessageChannel; purpose?: MessagePurpose; include_inactive?: boolean } = {}) =>
  http.get<ApiMessageTemplate[]>(`/companies/${enc(companyId)}/message-templates`, q)
/** Admin of the company. E-mail: subject required; SMS: no subject. Merge fields {prénom} {représentant} {compagnie} {no} {date}. */
export const createMessageTemplate = (companyId: Uuid, body: MessageTemplateBody & { name: string; channel: MessageChannel; purpose: MessagePurpose; body: string }) =>
  http.post<ApiMessageTemplate>(`/companies/${enc(companyId)}/message-templates`, body)
/** The channel cannot change. */
export const updateMessageTemplate = (id: Uuid, body: Omit<MessageTemplateBody, 'channel'>) => http.patch<ApiMessageTemplate>(`/message-templates/${enc(id)}`, body)
/** 409 IN_USE when an automatic follow-up step uses it. */
export const deleteMessageTemplate = (id: Uuid) => http.del(`/message-templates/${enc(id)}`)

// ── Paramètres › Suivis automatiques ─────────────────────────────────────────
export const listFollowUpSteps = (companyId: Uuid) => http.get<ApiFollowUpStep[]>(`/companies/${enc(companyId)}/follow-up-steps`)
/** The whole sequence: steps left out are removed. Admin of the company. Messages are not sent yet. */
export const saveFollowUpSteps = (companyId: Uuid, steps: FollowUpStepBody[]) =>
  http.put<ApiFollowUpStep[]>(`/companies/${enc(companyId)}/follow-up-steps`, { steps })

// ── Paramètres › Réception des leads (intake keys, admins) ───────────────────
/** Keys the caller manages; the key itself is never returned here. */
export const listIntakeKeys = (companyId?: Uuid) => http.get<ApiIntakeKey[]>('/intake-keys', companyId ? { company_id: companyId } : undefined)
/** company_id null = group form (admin of every company). `key` is shown this once. */
export const createIntakeKey = (body: { name: string; source_id: Uuid; company_id: Uuid | null }) =>
  http.post<ApiIntakeKey & { key: string }>('/intake-keys', body)
/** Keys are deactivated, never deleted. */
export const updateIntakeKey = (id: Uuid, body: { name?: string; is_active?: boolean }) => http.patch<ApiIntakeKey>(`/intake-keys/${enc(id)}`, body)

/** Every page of a cursor-paginated list (200 rows per request). */
export async function fetchAll<T>(load: (cursor?: string) => Promise<Page<T>>, max = 5000): Promise<T[]> {
  const out: T[] = []
  let cursor: string | undefined
  do {
    const page = await load(cursor)
    out.push(...page.items)
    cursor = page.next_cursor ?? undefined
  } while (cursor && out.length < max)
  return out
}

// ── Client page by link (public: no sign-in, the token in the link is the credential) ──
/** GET /portal/:token/quote — the quote (GET /quotes/:id shape, no costs), its client, company and rep. */
export interface PortalQuoteResponse {
  quote: ApiQuote
  client: Omit<ApiClient, 'quotes_count' | 'lifetime_value' | 'last_activity_at' | 'sms_consent' | 'merged_into_client_id'> | null
  company: Omit<ApiCompanySettings, 'twilio_phone' | 'target_margin_pct'> | null
  rep: { id: Uuid; first_name: string; last_name: string; phone: string | null; email: string } | null
  /** Saved when the client accepted on the page: signer's name, time, drawn image (short-lived URL). */
  signature: { name: string; at: string; url: string | null } | null
  /** Files the team shared with the client, each with a short-lived download link. */
  attachments?: PortalAttachment[]
  /** Signed quotes: the cancellation request, its deadline (10 days after signing) and whether one can be sent. */
  cancellation?: PortalCancellation | null
  /** The company's active refusal reasons, for the client's « Refuser » form. */
  refusal_reasons?: { key: string; label: string }[]
}
export interface PortalAttachment { id: Uuid; name: string; mime_type: string; size_bytes: string; url: string | null }
export type CancelReason = 'price_too_high' | 'timeline_too_long' | 'chose_other_contractor' | 'project_postponed' | 'other'
export interface PortalCancellation { requested_at: string | null; reason: CancelReason | null; comment: string | null; deadline: string; can_request: boolean }
const portalPath = (token: string) => `/portal/${enc(token)}`
/** `open`: the page was just opened from the link (the server counts it as an open of the quote). */
export const portalQuote = (token: string, open = false) =>
  request<PortalQuoteResponse>('GET', `${portalPath(token)}/quote`, { anonymous: true, query: { open: open || undefined } })
export const portalSetAddon = (token: string, addonId: Uuid, isIncluded: boolean) =>
  request<PortalQuoteResponse>('PATCH', `${portalPath(token)}/addons/${enc(addonId)}`, { anonymous: true, body: { is_included: isIncluded } })
export const portalAccept = (token: string, body: { signer_name: string; signature_png: string; consent_text: string }) =>
  request<PortalQuoteResponse>('POST', `${portalPath(token)}/accept`, { anonymous: true, body })
export const portalRefuse = (token: string, body: Parameters<typeof refuseQuote>[1]) =>
  request<PortalQuoteResponse>('POST', `${portalPath(token)}/refuse`, { anonymous: true, body })
/** The client gives (or clears, null) their CAA-Québec member number: the quote comes back with the discount. */
export const portalSetCaa = (token: string, memberNumber: string | null) =>
  request<PortalQuoteResponse>('PATCH', `${portalPath(token)}/caa`, { anonymous: true, body: { member_number: memberNumber } })
/** The client writes to the team: an unread message of their conversation (stops the follow-ups). 5 per hour. */
export const portalMessage = (token: string, body: string) => request<{ sent: true }>('POST', `${portalPath(token)}/message`, { anonymous: true, body: { body } })
/** Signed quotes, within 10 days, once: recorded, sent to the team and confirmed by e-mail. The status does not change. */
export const portalCancel = (token: string, body: { reason: CancelReason; comment?: string | null }) =>
  request<PortalQuoteResponse>('POST', `${portalPath(token)}/cancel`, { anonymous: true, body })
/** { url }: short-lived link to the PDF last sent to the client. */
export const portalPdf = (token: string) => request<{ url: string }>('GET', `${portalPath(token)}/pdf`, { anonymous: true })
/** { url }: short-lived link to the stored HTML of the client PDF last sent (for the client's signed copy). */
export const portalDocumentHtml = (token: string) => request<{ url: string }>('GET', `${portalPath(token)}/document-html`, { anonymous: true })

// ── Payment schedules, payments, real profit, attachments (quote) ────────────
export const listPaymentSchedules = (companyId: Uuid) => http.get<ApiPaymentSchedule[]>(`/companies/${enc(companyId)}/payment-schedules`)
/** Admin. Steps add up to 100; is_default unsets the previous default. 409 NAME_TAKEN. */
export const createPaymentSchedule = (companyId: Uuid, body: PaymentScheduleBody & { name: string; steps: PaymentStep[] }) =>
  http.post<ApiPaymentSchedule>(`/companies/${enc(companyId)}/payment-schedules`, body)
export const updatePaymentSchedule = (id: Uuid, body: PaymentScheduleBody) => http.patch<ApiPaymentSchedule>(`/payment-schedules/${enc(id)}`, body)
export const deletePaymentSchedule = (id: Uuid) => http.del(`/payment-schedules/${enc(id)}`)
export const listPayments = (quoteId: Uuid) => http.get<ApiPaymentSummary>(`/quotes/${enc(quoteId)}/payments`)
/** Signed quotes only. */
export const addPayment = (quoteId: Uuid, body: PaymentBody) => http.post<ApiPaymentSummary>(`/quotes/${enc(quoteId)}/payments`, body)
export const removePayment = (quoteId: Uuid, paymentId: Uuid) => http.del<ApiPaymentSummary>(`/quotes/${enc(quoteId)}/payments/${enc(paymentId)}`)
/** Admin of the quote's company. */
export const getActualProfit = (quoteId: Uuid) => http.get<ApiActualProfit>(`/quotes/${enc(quoteId)}/actual-profit`)
export const setFinalAmount = (quoteId: Uuid, finalAmount: Decimal | null) => http.put<ApiActualProfit>(`/quotes/${enc(quoteId)}/actual-profit/final-amount`, { final_amount: finalAmount })
export const addCostEntry = (quoteId: Uuid, body: CostEntryBody) => http.post<ApiActualProfit>(`/quotes/${enc(quoteId)}/cost-entries`, body)
export const removeCostEntry = (quoteId: Uuid, entryId: Uuid) => http.del<ApiActualProfit>(`/quotes/${enc(quoteId)}/cost-entries/${enc(entryId)}`)
export const listAttachments = (quoteId: Uuid) => http.get<ApiQuoteAttachment[]>(`/quotes/${enc(quoteId)}/attachments`)
/** PDF, JPEG, PNG, WebP or HEIC, 20 MB max. Text fields go before the file. */
export function uploadAttachment(quoteId: Uuid, file: File, shareWithClient = false) {
  const form = new FormData()
  form.append('name', file.name)
  form.append('share_with_client', String(shareWithClient))
  form.append('file', file, file.name)
  return request<ApiQuoteAttachment>('POST', `/quotes/${enc(quoteId)}/attachments`, { body: form })
}
export const updateAttachment = (quoteId: Uuid, id: Uuid, body: { name?: string; share_with_client?: boolean }) =>
  http.patch<ApiQuoteAttachment>(`/quotes/${enc(quoteId)}/attachments/${enc(id)}`, body)
export const removeAttachment = (quoteId: Uuid, id: Uuid) => http.del(`/quotes/${enc(quoteId)}/attachments/${enc(id)}`)

