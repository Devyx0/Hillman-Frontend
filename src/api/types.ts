/**
 * Response and request shapes of the Hillman Centrale API (Phase 1), as returned by the backend services.
 * Money, quantities, rates and other Postgres numerics are decimal strings ("1234.56"). Timestamps are ISO strings,
 * dates are YYYY-MM-DD. Phones are E.164 ("+15145551234").
 */

export type Uuid = string
export type Decimal = string

export type MembershipRole = 'admin' | 'coordination' | 'representative'
export type ClientType = 'residential' | 'commercial' | 'contractor'
/**
 * Lead stages. The first four and `disqualified` are set by hand; the five quote stages are set by the server from the
 * lead's quotes (created, sent, needs a follow-up, signed, all refused) and cannot be set by hand.
 */
export type LeadStage =
  | 'new'
  | 'contacted'
  | 'qualified'
  | 'appointment_booked'
  | 'quote_created'
  | 'quote_sent'
  | 'follow_up_required'
  | 'signed'
  | 'refused'
  | 'disqualified'
export type ManualLeadStage = 'new' | 'contacted' | 'qualified' | 'appointment_booked' | 'disqualified'
export type QuoteStatus =
  | 'none' | 'in_quote' | 'in_progress' | 'to_call_back' | 'to_call_back_next_year' | 'client_will_call_back'
  | 'reminder_email_sent' | 'signed' | 'reminder_email_error' | 'completed' | 'paid' | 'refused'
/** Statuses a user may set with PATCH /quotes/:id/status. */
export type ManualQuoteStatus = 'in_quote' | 'in_progress' | 'to_call_back' | 'to_call_back_next_year' | 'client_will_call_back' | 'completed'
export type RefusalReason = 'price_too_high' | 'timeline_too_long' | 'chose_other_contractor' | 'project_postponed' | 'other' | 'other_variant_chosen'
/** A company's refusal reason (built-in ones can be renamed or turned off, never removed). */
export interface ApiRefusalReason { key: string; label: string; sort_order: number; is_system: boolean; is_active: boolean }
export type ObligationForm = 'pitched_roof' | 'flat_roof' | 'metal_roof' | 'gutter' | 'renovation'
export type ExpertiseStatus = 'included' | 'not_included' | 'to_verify'
export type DocumentKind = 'client_quote' | 'quantity_list' | 'signed_contract' | 'work_order'
export type ConsentChannel = 'email' | 'sms'
export type ManualConsentSource = 'verbal' | 'written' | 'web_form' | 'email' | 'sms' | 'portal'
export type AuditTable = 'quotes' | 'quote_addons' | 'quote_cost_lines' | 'clients'
export type AuditAction = 'create' | 'update' | 'delete' | 'status_change' | 'price_change' | 'send' | 'sign' | 'merge' | 'export'

export interface Page<T> {
  items: T[]
  next_cursor: string | null
  /** All matching rows across pages (GET /quotes, same filters); absent on lists that don't count. */
  total?: number
}

// ── Reference data ───────────────────────────────────────────────────────────
export interface MeResponse {
  user: { id: Uuid; email: string | null; first_name: string; last_name: string; phone: string | null; calendar_color: string | null }
  memberships: { company_id: Uuid; company_name: string; slug: string; role: MembershipRole }[]
}

export interface ApiCompany {
  id: Uuid
  slug: string
  name: string
  legal_name: string
  quote_prefix: string | null
  payment_terms: string | null
  phone: string | null
  website: string | null
  civic_number: string | null
  street: string | null
  city: string | null
  postal_code: string | null
  province_code: string
  rbq_number: string | null
  neq: string | null
  gst_number: string | null
  qst_number: string | null
  /** Percent, e.g. "5.000". */
  gst_rate: Decimal
  /** Percent, e.g. "9.975". */
  qst_rate: Decimal
  brand_color: string | null
  logo_file_id: Uuid | null
}

export interface ApiWorkType {
  id: Uuid
  name: string
  obligation_form: ObligationForm
  sort_order: number
  is_active: boolean
}

export interface ApiRepresentative {
  id: Uuid
  first_name: string
  last_name: string
  calendar_color: string | null
  role: MembershipRole
}

export interface ApiLeadSource {
  id: Uuid
  name: string
  sort_order: number
  is_active: boolean
}

export interface CatalogueScopeItem { id: Uuid; section_id: Uuid; text: string; is_checked_by_default: boolean; sort_order: number; is_active: boolean }
export interface CatalogueScopeSection { id: Uuid; name: string; sort_order: number; is_active: boolean; items: CatalogueScopeItem[] }
export interface CatalogueExpertiseItem { id: Uuid; section_name: string; text: string; default_status: ExpertiseStatus | null; sort_order: number; is_active: boolean }
export interface CatalogueWarrantyOption { id: Uuid; group_id: Uuid; label: string; sort_order: number; is_active: boolean }
export interface CatalogueWarrantyGroup { id: Uuid; name: string; allows_custom_text: boolean; sort_order: number; is_active: boolean; options: CatalogueWarrantyOption[] }
export interface CatalogueCostItem {
  id: Uuid
  category_id: Uuid
  name: string
  unit: string | null
  sell_price: Decimal
  sort_order: number
  is_active: boolean
  /** Admin and coordination only (key absent for representatives). */
  cost_price?: Decimal | null
}
export interface CatalogueCostCategory {
  id: Uuid
  general_category_id: Uuid
  name: string
  sort_order: number
  is_active: boolean
  /** Admin and coordination only (key absent for representatives). */
  target_margin_pct?: Decimal | null
  items: CatalogueCostItem[]
}
export interface CatalogueGeneralCategory { id: Uuid; name: string; print_lines_on_quote: boolean; sort_order: number; is_active: boolean; categories: CatalogueCostCategory[] }
export interface CatalogueAddonPreset {
  id: Uuid
  description: string
  default_amount: Decimal
  option_group: string | null
  warranty_text: string | null
  video_url: string | null
  is_added_to_new_quotes: boolean
  is_client_selectable: boolean
  sort_order: number
  is_active: boolean
}
export interface CatalogueTemplateItem {
  id: Uuid
  template_id: Uuid
  scope_item_id: Uuid | null
  cost_item_id: Uuid | null
  addon_preset_id: Uuid | null
  quantity: Decimal | null
  is_included: boolean
}
export interface CatalogueTemplate { id: Uuid; name: string; work_type_id: Uuid | null; sort_order: number; is_active: boolean; notes_html?: string | null; warranty_note?: string | null; items: CatalogueTemplateItem[] }

export interface ApiCatalogue {
  scope_sections: CatalogueScopeSection[]
  expertise_items: CatalogueExpertiseItem[]
  warranty_groups: CatalogueWarrantyGroup[]
  cost_general_categories: CatalogueGeneralCategory[]
  addon_presets: CatalogueAddonPreset[]
  quote_templates: CatalogueTemplate[]
}

// ── Clients ──────────────────────────────────────────────────────────────────
export interface ClientFields {
  client_type?: ClientType
  organization_name?: string | null
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  alternate_phone?: string | null
  email?: string | null
  civic_number?: string | null
  street?: string | null
  city?: string | null
  postal_code?: string | null
  province_code?: string
  country_code?: string
  language?: 'fr' | 'en'
  source_id?: Uuid | null
}

export interface ApiClient {
  id: Uuid
  company_id: Uuid
  client_type: ClientType
  organization_name: string | null
  first_name: string | null
  last_name: string | null
  phone: string | null
  alternate_phone: string | null
  email: string | null
  civic_number: string | null
  street: string | null
  city: string | null
  postal_code: string | null
  province_code: string
  country_code: string
  merged_into_client_id: Uuid | null
  created_at: string
  updated_at: string
  quotes_count: number
  lifetime_value: Decimal
  last_activity_at: string
  sms_consent: boolean
  /** Language for everything sent to the client (texts, e-mails, PDF, client page). */
  language?: 'fr' | 'en'
  source_id?: Uuid | null
}

export interface ApiClientQuote {
  id: Uuid
  number: string
  company_id: Uuid
  status: QuoteStatus
  quote_date: string
  work_summary: string | null
  assigned_user_id: Uuid | null
  total_amount: Decimal
  quote_prefix: string | null
  company_name: string
  display_number: string
  /** Imported from the old system (Logicia). */
  is_migrated?: boolean
}

export interface ApiClientDetail extends ApiClient {
  quotes_by_company: { company_id: Uuid; company_name: string; quotes: ApiClientQuote[] }[]
}

export interface DuplicateMatch {
  id: Uuid
  first_name: string | null
  last_name: string | null
  organization_name: string | null
  phone: string | null
  alternate_phone: string | null
  email: string | null
  city: string | null
}

// ── Leads ────────────────────────────────────────────────────────────────────
export interface ApiLead {
  id: Uuid
  company_id: Uuid
  client_id: Uuid | null
  source_id: Uuid
  source_detail: string | null
  external_reference: string | null
  first_name: string | null
  last_name: string | null
  organization_name: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  work_type_id: Uuid | null
  request_message: string | null
  ai_summary: string | null
  /** A built-in stage, or one the company added (c_…, GET /companies/:id/lead-stages). */
  stage: LeadStage | (string & {})
  /** Last time the stage changed (set by the server on every change: by hand, from quotes, from a booked visit). */
  stage_changed_at?: string
  assigned_user_id: Uuid | null
  created_by_user_id: Uuid | null
  created_at: string
  updated_at: string
  company_name: string
  source_name: string
  work_type_name: string | null
  rep_first_name: string | null
  rep_last_name: string | null
}

export interface ApiLeadDetail extends ApiLead {
  client: { id: Uuid; first_name: string | null; last_name: string | null; organization_name: string | null; phone: string | null; email: string | null; city: string | null } | null
  quotes: { id: Uuid; number: string; status: QuoteStatus; quote_date: string; total_amount: Decimal; display_number: string }[]
}

export interface CreateLeadBody {
  company_id?: Uuid
  source_id: Uuid
  assigned_user_id?: Uuid | null
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  email?: string | null
  city?: string | null
  request_message?: string | null
}

export interface UpdateLeadBody {
  source_id?: Uuid
  assigned_user_id?: Uuid | null
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  email?: string | null
  city?: string | null
  request_message?: string | null
  address?: string | null
  /** A stage set by hand: a built-in one or one the company added. */
  stage?: ManualLeadStage | (string & {})
}

export interface IntakeLeadBody {
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  email?: string | null
  city?: string | null
  request_message?: string | null
  company?: string
  external_reference?: string | null
  source_detail?: string | null
  website?: string
}

// ── Quotes ───────────────────────────────────────────────────────────────────
export interface ApiQuoteListItem {
  id: Uuid
  number: string
  quote_prefix: string | null
  company_id: Uuid
  company_name: string
  client_id: Uuid
  client_first_name: string | null
  client_last_name: string | null
  client_organization: string | null
  status: QuoteStatus
  quote_date: string
  work_summary: string | null
  site_city: string | null
  assigned_user_id: Uuid | null
  rep_first_name: string | null
  rep_last_name: string | null
  total_amount: Decimal
  view_count: number
  /** Imported from the old system (Logicia): shown as « Ancienne », view and download only. */
  is_migrated?: boolean
  source_name: string
  work_type_name: string | null
  last_viewed_at: string | null
  first_sent_at: string | null
  refusal_reason: RefusalReason | null
  /** The company refusal reason chosen, and its name there (custom and turned-off reasons included). */
  refusal_reason_key?: string | null
  refusal_reason_label?: string | null
  follow_ups_stopped_at: string | null
  variant_of_quote_id: Uuid | null
  variant_label: string | null
  display_number: string
  /** Admin and coordination of the quote's company only. */
  estimated_cost_amount?: Decimal
  margin_pct?: Decimal | null
}

export interface RoofObligations {
  quote_id?: Uuid
  area_sqft: Decimal | null
  base_area_sqft: Decimal | null
  upturn_area_sqft: Decimal | null
  slope_count: number | null
  storey_count: number | null
  drain_count: number | null
  estimated_days: Decimal | null
  pitch_rise: Decimal | null
  note: string | null
}

export interface GutterSide { side: 'front' | 'back' | 'left' | 'right' | 'other'; label?: string | null; gutter_ft?: Decimal | null; downspout_ft?: Decimal | null; downspout_count?: number | null }
/** « Toit » on the gutter form: the roof material (the slope is roof_pitch). */
export type RoofType = 'shingles' | 'metal' | 'membrane'
export interface GutterObligations {
  quote_id?: Uuid
  material: 'aluminum' | 'steel' | null
  gutter_size_in: number | null
  gutter_color: string | null
  downspout_color: string | null
  has_supreme_screw_hook: boolean
  gutter_length_ft: Decimal | null
  downspout_length_ft: Decimal | null
  /** When set, the two totals above are its sums (the server adds them). */
  lengths_by_side?: GutterSide[] | null
  downspout_count?: number | null
  /** « Enlever et disposer (E.G.E) ». */
  remove_existing?: boolean
  ladders: string | null
  storeys: string | null
  /** « Pente du toit », free text (e.g. 8/12). */
  roof_pitch: string | null
  roof_type?: RoofType | null
  leaning: string | null
  drip: string | null
  note: string | null
}

export interface RenovationObligations {
  quote_id?: Uuid
  other_work_title: string | null
  description: string | null
  area_sqft: Decimal | null
  estimated_days: Decimal | null
  note: string | null
}

export type AnyObligations = RoofObligations | GutterObligations | RenovationObligations

export interface QuoteScopeItem { id: Uuid; quote_id: Uuid; scope_item_id: Uuid | null; section_title: string; text: string; sort_order: number }
export interface QuoteExpertiseItem { id: Uuid; quote_id: Uuid; expertise_item_id: Uuid | null; section_name: string; text: string; status: ExpertiseStatus; note: string | null; sort_order: number }
export interface QuoteWarranty { id: Uuid; warranty_group_id: Uuid; group_name: string; warranty_option_id: Uuid | null; option_label: string | null; custom_text: string | null }
export interface QuoteCostLine {
  id: Uuid
  quote_id: Uuid
  cost_item_id: Uuid | null
  category_label: string
  description: string
  unit: string | null
  quantity: Decimal
  unit_price: Decimal
  print_on_quote: boolean
  sort_order: number
  /** Admin and coordination only. */
  unit_cost?: Decimal | null
}
export interface QuoteAddon {
  id: Uuid
  quote_id: Uuid
  addon_preset_id: Uuid | null
  description: string
  amount: Decimal
  /** « Inclus dans le prix »: counted in the taxed subtotal. */
  is_included: boolean
  option_group: string | null
  is_client_selectable: boolean
  warranty_text: string | null
  video_url: string | null
  sort_order: number
}
export interface QuotePhoto {
  id: Uuid
  title: string | null
  note: string | null
  is_primary: boolean
  sort_order: number
  file_id: Uuid
  mime_type: string
  annotation_data: unknown
  /** The drawn photo printed on the PDF (QA #9); null when none was uploaded. */
  annotated_file_id?: Uuid | null
  /** Short-lived signed URL (null when it could not be created). */
  url: string | null
}

export interface ApiQuote {
  id: Uuid
  number: string
  company_id: Uuid
  company_name: string
  client_id: Uuid
  lead_id: Uuid | null
  source_id: Uuid
  work_type_id: Uuid | null
  assigned_user_id: Uuid | null
  status: QuoteStatus
  quote_date: string
  work_summary: string | null
  site_civic_number: string | null
  site_street: string | null
  site_city: string | null
  site_postal_code: string | null
  site_province_code: string | null
  site_country_code: string | null
  site_note: string | null
  base_price: Decimal | null
  discount_amount: Decimal
  price_comments: string | null
  gst_rate: Decimal
  qst_rate: Decimal
  subtotal_amount: Decimal
  gst_amount: Decimal
  qst_amount: Decimal
  total_amount: Decimal
  payment_terms: string | null
  notes_html: string | null
  warranty_note: string | null
  /** CAA-Québec member: the rate and cap kept when the number was set, and the discount applied to the subtotal. */
  caa_member_number?: string | null
  caa_discount_pct?: Decimal | null
  caa_discount_max?: Decimal | null
  caa_discount_amount?: Decimal
  /** The company schedule chosen, and the copy kept on the quote (choose it again to refresh it). */
  payment_schedule_id?: Uuid | null
  payment_schedule?: { name: string; steps: PaymentStep[] } | null
  /** Printed on the crew's work order (quantity list); never on the client's quote. */
  work_order_note?: string | null
  first_sent_at: string | null
  view_count: number
  /** Imported from the old system (Logicia): shown as « Ancienne », view and download only. */
  is_migrated?: boolean
  last_viewed_at: string | null
  accepted_at: string | null
  accepted_via: 'client_portal' | 'office' | null
  refused_at: string | null
  refusal_reason: RefusalReason | null
  /** The company refusal reason chosen (custom ones too); refusal_reason keeps the built-in value (other for a custom one). */
  refusal_reason_key?: string | null
  /** The company's name for refusal_reason_key (custom and turned-off reasons included). */
  refusal_reason_label?: string | null
  refusal_comment: string | null
  follow_ups_stopped_at: string | null
  follow_up_stop_reason: string | null
  variant_of_quote_id: Uuid | null
  variant_label: string | null
  created_by_user_id: Uuid | null
  created_at: string
  updated_at: string
  display_number: string
  work_type: { id: Uuid; name: string; obligation_form: ObligationForm } | null
  obligations: AnyObligations | null
  scope_items: QuoteScopeItem[]
  expertise_items: QuoteExpertiseItem[]
  warranties: QuoteWarranty[]
  cost_lines: QuoteCostLine[]
  addons: QuoteAddon[]
  photos: QuotePhoto[]
  totals: { subtotal: Decimal; gst: Decimal; qst: Decimal; total: Decimal }
  /** Admin and coordination only (null for representatives). */
  costs: { estimated_cost_amount: Decimal; margin_amount: Decimal; margin_pct: Decimal | null } | null
  /** The drawn signature saved at acceptance (url: short-lived image link). Absent from older servers. */
  signature?: { name: string; at: string; in_person: boolean; url: string | null } | null
}

export interface UpdateQuoteBody {
  assigned_user_id?: Uuid
  source_id?: Uuid
  quote_date?: string
  work_summary?: string | null
  site_civic_number?: string | null
  site_street?: string | null
  site_city?: string | null
  site_postal_code?: string | null
  site_province_code?: string
  site_country_code?: string
  site_note?: string | null
  base_price?: Decimal | null
  discount_amount?: Decimal
  price_comments?: string | null
  payment_terms?: string | null
  notes_html?: string | null
  warranty_note?: string | null
  /** null: not a member (removes the discount). */
  caa_member_number?: string | null
  payment_schedule_id?: Uuid | null
  work_order_note?: string | null
}

// ── Payments, schedules, real costs, attachments ─────────────────────────────
export interface PaymentStep { label: string; percent: Decimal }
export interface ApiPaymentSchedule {
  id: Uuid
  company_id: Uuid
  name: string
  steps: PaymentStep[]
  is_default: boolean
  sort_order: number
  is_active: boolean
}
export interface PaymentScheduleBody { name?: string; steps?: PaymentStep[]; is_default?: boolean; sort_order?: number; is_active?: boolean }
export type PaymentMethod = 'cheque' | 'cash' | 'transfer' | 'card' | 'financing' | 'other'
export interface ApiPayment {
  id: Uuid
  quote_id: Uuid
  amount: Decimal
  received_on: string
  method: PaymentMethod
  reference: string | null
  note: string | null
  created_by_user_id: Uuid | null
  created_at: string
}
export interface ApiPaymentSummary {
  total_amount: Decimal
  total_paid: Decimal
  /** Negative when more was received than the total. */
  balance: Decimal
  schedule: { name: string; steps: (PaymentStep & { amount: Decimal; paid: Decimal; status: 'paid' | 'partial' | 'due' })[] } | null
  payments: ApiPayment[]
}
export interface PaymentBody { amount: Decimal; received_on: string; method: PaymentMethod; reference?: string | null; note?: string | null }
export type CostEntryKind = 'supplier_invoice' | 'container' | 'wages' | 'fixed_costs' | 'other'
export interface ApiCostEntry { id: Uuid; quote_id: Uuid; kind: CostEntryKind; label: string; amount: Decimal; incurred_on: string | null; created_by_user_id: Uuid | null; created_at: string }
export interface ApiActualProfit {
  /** The amount finally billed (before taxes); null: the signed subtotal counts. */
  final_amount: Decimal | null
  subtotal_amount: Decimal
  revenue: Decimal
  total_costs: Decimal
  profit: Decimal
  profit_pct: Decimal | null
  entries: ApiCostEntry[]
}
export interface CostEntryBody { kind: CostEntryKind; label: string; amount: Decimal; incurred_on?: string | null }
export interface ApiQuoteAttachment {
  id: Uuid
  quote_id: Uuid
  file_id: Uuid
  name: string
  share_with_client: boolean
  mime_type: string
  size_bytes: string
  created_by_user_id: Uuid | null
  created_at: string
  /** Short-lived download link. */
  url: string | null
}

export interface ApiDocument {
  id: Uuid
  quote_id: Uuid
  kind: DocumentKind
  include_costs: boolean
  include_work_prices: boolean
  /** The server's HTML copy of the document; null for documents stored before the frontend made the PDFs. */
  html_file_id?: Uuid | null
  created_by_user_id: Uuid | null
  created_at: string
}

export interface DownloadLink {
  url: string
  expires_in_seconds: number
}

// ── Consents ─────────────────────────────────────────────────────────────────
export interface ApiConsentRow {
  id: string
  company_id: Uuid
  company_name: string
  channel: ConsentChannel
  is_granted: boolean
  captured_at: string
  expires_at: string | null
  source: string
  evidence: string | null
  recorded_by_user_id: Uuid | null
  recorded_by_name: string | null
}
export type ApiCurrentConsent = Omit<ApiConsentRow, 'evidence' | 'recorded_by_name'> & { is_current: boolean }
export type ApiSavedConsent = Omit<ApiConsentRow, 'recorded_by_name'> & { is_current: boolean }

export interface ApiConsents {
  client_id: Uuid
  current: ApiCurrentConsent[]
  history: ApiConsentRow[]
}

/** GET /companies/:id/opt-outs: a client whose latest consent for a channel is a withdrawal. */
export interface ApiOptOut {
  client_id: Uuid
  first_name: string | null
  last_name: string | null
  organization_name: string | null
  phone: string | null
  email: string | null
  channel: ConsentChannel
  source: string
  withdrawn_at: string
}

export interface CreateConsentBody {
  channel: ConsentChannel
  is_granted: boolean
  source: ManualConsentSource
  evidence?: string | null
  captured_at?: string
}

// ── Audit log ────────────────────────────────────────────────────────────────
export interface ApiAuditEntry {
  id: string
  occurred_at: string
  company_id: Uuid | null
  company_name: string | null
  actor_type: string
  actor_user_id: Uuid | null
  actor_name: string | null
  action: AuditAction | string
  table_name: AuditTable | string
  record_id: Uuid
  summary: string | null
  /** Changed fields (update rows); null for inserts and deletes. */
  changes: { field: string; old: unknown; new: unknown }[] | null
  old_values?: Record<string, unknown> | null
  new_values?: Record<string, unknown> | null
}

// ── Group view ───────────────────────────────────────────────────────────────
export interface GroupBucket {
  quotes_count: number
  total_amount: Decimal
  open_count: number
  open_amount: Decimal
  won_count: number
  won_amount: Decimal
  refused_count: number
  refused_amount: Decimal
  win_rate_pct: number | null
  by_status: { status: QuoteStatus; count: number; amount: Decimal }[]
}

/** GET /pipeline/summary: Leads board counts. Imported quotes older than `excluded_old_migrated.before` are left out of `quotes`. */
export interface ApiPipelineSummary {
  company: Uuid | null
  rep: Uuid | null
  /** Built-in stages (0 when empty), then the stages a company added that have leads. */
  leads: Record<LeadStage, number> & Record<string, number>
  /** Count and subtotal (before tax, decimal string) per status; every status present. */
  quotes: Record<QuoteStatus, { count: number; subtotal: string }>
  excluded_old_migrated: { before: string; count: number }
}

export interface ApiGroupSummary {
  period: { from: string | null; to: string | null }
  group: GroupBucket
  companies: (GroupBucket & { company_id: Uuid; slug: string; name: string; quote_prefix: string | null; brand_color: string | null })[]
}

// ── Lead conversion ──────────────────────────────────────────────────────────
/** POST /leads/:id/convert: exactly one of client_id (existing client of the lead's company) or client (new). */
export interface ConvertLeadBody {
  client_id?: Uuid
  client?: ClientFields & { force?: boolean }
  work_type_id: Uuid
  /** Default: the caller if a representative, else the lead's representative (400 when neither). */
  assigned_user_id?: Uuid
  template_id?: Uuid
  work_summary?: string | null
}

export interface ConvertLeadResult {
  lead: ApiLeadDetail
  quote: ApiQuote
}

// ── Notes ────────────────────────────────────────────────────────────────────
export type NoteSubject = 'client' | 'lead' | 'quote'

export interface ApiNote {
  id: Uuid
  client_id: Uuid | null
  lead_id: Uuid | null
  quote_id: Uuid | null
  author_user_id: Uuid | null
  author_first_name: string | null
  author_last_name: string | null
  body: string
  created_at: string
  updated_at: string
}

// ── Users ────────────────────────────────────────────────────────────────────
export interface ApiMyProfile {
  id: Uuid
  email: string | null
  first_name: string
  last_name: string
  phone: string | null
  calendar_color: string | null
}

export interface UpdateMeBody {
  first_name?: string
  last_name?: string
  phone?: string | null
  /** #RRGGBB */
  calendar_color?: string
}

export interface ApiCompanyUser {
  user_id: Uuid
  email: string | null
  first_name: string
  last_name: string
  phone: string | null
  role: MembershipRole
  is_active: boolean
  /** false for staff without a Supabase login */
  has_login: boolean
  invited_at: string | null
  /** null = invited but never signed in */
  last_sign_in_at: string | null
  member_since: string
}

export interface InviteUserBody {
  email: string
  first_name: string
  last_name: string
  role: MembershipRole
}

// ── Paramètres (settings) ────────────────────────────────────────────────────
/** GET /companies/:id/settings: every column of the company, plus the logo. */
export interface ApiCompanySettings extends ApiCompany {
  is_active: boolean
  country_code: string
  /** Shown here, set with PATCH /companies/:id/sending (E.164 / bare address). */
  twilio_phone: string | null
  email_from: string | null
  reply_to_email: string | null
  terms_and_conditions: string | null
  /** Admin and coordination only (key absent for representatives). */
  target_margin_pct?: Decimal | null
  logo: { file_id: Uuid; mime_type: string | null; url: string | null } | null
  /** CAA-Québec member discount (percent of the subtotal, optional cap in $); null: not offered. */
  caa_discount_pct?: Decimal | null
  caa_discount_max?: Decimal | null
  fax?: string | null
  /** E-mail printed on quotes (the sending address stays in Envoi). */
  display_email?: string | null
  /** Footer image printed at the bottom of quotes. */
  footer?: { file_id: Uuid; mime_type: string | null; url: string | null } | null
  /** Follow-up sending window (HH:MM, Québec time) and whether a client reply stops them. */
  follow_up_send_from?: string | null
  follow_up_send_to?: string | null
  follow_up_stop_on_reply?: boolean
  /** Loi 25 (QA #60): privacy officer, public address, retention in months, consent wording. */
  privacy_officer_name?: string | null
  privacy_email?: string | null
  privacy_retention_months?: number | null
  privacy_consent_text?: string | null
  created_at: string
  updated_at: string
}
/** PATCH /companies/:id/settings: only the fields sent change. Rates are percent strings ("5", "9.975"). */
export type UpdateCompanySettingsBody = Partial<{
  name: string
  legal_name: string
  quote_prefix: string | null
  phone: string | null
  website: string | null
  civic_number: string | null
  street: string | null
  city: string | null
  postal_code: string | null
  province_code: string
  rbq_number: string | null
  neq: string | null
  gst_number: string | null
  qst_number: string | null
  gst_rate: string
  qst_rate: string
  brand_color: string | null
  terms_and_conditions: string | null
  payment_terms: string | null
  target_margin_pct: string | null
  caa_discount_pct: string | null
  caa_discount_max: string | null
  fax: string | null
  display_email: string | null
  follow_up_send_from: string
  follow_up_send_to: string
  follow_up_stop_on_reply: boolean
  privacy_officer_name: string | null
  privacy_email: string | null
  privacy_retention_months: number | null
  privacy_consent_text: string | null
}>
export interface QuoteNumbering { next_number: number; highest_used: number | null }

export type CatalogueEntityKey =
  | 'work-types' | 'scope-sections' | 'scope-items' | 'expertise-items' | 'warranty-groups' | 'warranty-options'
  | 'cost-general-categories' | 'cost-categories' | 'cost-items' | 'addon-presets'
export interface ApplyMarginResult { margin_pct: number; category_id: Uuid | null; items_updated: number }

/** A quote template line: exactly one target. */
export type TemplateItemBody =
  | { scope_item_id: Uuid }
  | { cost_item_id: Uuid; quantity?: string | null }
  | { addon_preset_id: Uuid; is_included?: boolean }
export interface ApiQuoteTemplate {
  id: Uuid
  company_id: Uuid
  name: string
  work_type_id: Uuid | null
  sort_order: number
  is_active: boolean
  /** Copied into a quote's notes / warranty note when the template is applied and the quote has none. */
  notes_html?: string | null
  warranty_note?: string | null
  items: Omit<CatalogueTemplateItem, 'template_id'>[]
}
export interface QuoteTemplateBody {
  name?: string
  work_type_id?: Uuid | null
  sort_order?: number
  is_active?: boolean
  notes_html?: string | null
  warranty_note?: string | null
  items?: TemplateItemBody[]
}

export type MessageChannel = 'email' | 'sms'
export type MessagePurpose = 'quote_delivery' | 'follow_up' | 'appointment_reminder' | 'general'
export interface ApiMessageTemplate {
  id: Uuid
  /** null = shared by every company. */
  company_id: Uuid | null
  name: string
  channel: MessageChannel
  purpose: MessagePurpose
  subject: string | null
  body: string
  is_active: boolean
  updated_at: string
}
export interface MessageTemplateBody {
  name?: string
  channel?: MessageChannel
  purpose?: MessagePurpose
  subject?: string | null
  body?: string
  is_active?: boolean
}

export type FollowUpTrigger = 'quote_sent' | 'appointment'
export interface FollowUpStepBody {
  trigger: FollowUpTrigger
  /** quote_sent: 1…90 days after the first send; appointment: −30…0 days from the appointment. */
  offset_days: number
  /** HH:MM */
  send_time?: string
  channel: MessageChannel
  template_id: Uuid
  set_quote_status?: 'reminder_email_sent' | 'to_call_back' | null
  is_active?: boolean
}
export interface ApiFollowUpStep extends Required<Omit<FollowUpStepBody, 'set_quote_status'>> {
  id: Uuid
  template_name: string
  set_quote_status: 'reminder_email_sent' | 'to_call_back' | null
}

export interface ApiIntakeKey {
  id: Uuid
  name: string
  /** null = group form (each request names the company). */
  company_id: Uuid | null
  company_name: string | null
  source_id: Uuid
  source_name: string
  is_active: boolean
  created_at: string
}

// ── Agenda (appointments) ────────────────────────────────────────────────────
/** Visits and absences (`unavailable`) sit on a representative's agenda; work days are on a signed quote, with a crew. */
export type AppointmentType = 'estimation' | 'inspection' | 'signature' | 'client_revisit' | 'unavailable' | 'work_day'
export type AppointmentStatus = 'scheduled' | 'confirmed' | 'completed' | 'cancelled'
export interface ApiAppointment {
  id: Uuid
  company_id: Uuid
  company_name: string
  type: AppointmentType
  status: AppointmentStatus
  subject: string
  description: string | null
  /** ISO 8601 with offset. */
  starts_at: string
  ends_at: string
  crew_label: string | null
  origin: string
  assigned_user_id: Uuid | null
  created_by_user_id: Uuid | null
  created_at: string
  updated_at: string
  rep: { first_name: string; last_name: string; calendar_color: string | null } | null
  quote_id: Uuid | null
  quote: { display_number: string; status: QuoteStatus; total_amount: Decimal } | null
  client_id: Uuid | null
  client: { first_name: string | null; last_name: string | null; organization_name: string | null; phone: string | null; alternate_phone: string | null; email: string | null } | null
  lead_id: Uuid | null
  lead: { first_name: string | null; last_name: string | null; organization_name: string | null; phone: string | null; email: string | null } | null
  /** Read from the quote's job site, else the client, else the lead. */
  address: string | null
  city: string | null
  postal_code: string | null
}
export interface AppointmentBody {
  type?: AppointmentType
  starts_at?: string
  ends_at?: string
  assigned_user_id?: Uuid | null
  status?: AppointmentStatus
  subject?: string
  description?: string | null
  quote_id?: Uuid | null
  client_id?: Uuid | null
  lead_id?: Uuid | null
  crew_label?: string | null
  company_id?: Uuid
  /** Book even if the representative is already busy (after a 409 SCHEDULE_CONFLICT). */
  force?: boolean
  /** With status 'cancelled': text the client (else the lead) in their thread; notify_message or a default text. */
  notify_client?: boolean
  notify_message?: string
}

/** PATCH /appointments/:id with notify_client: what happened to the text (the cancellation stands either way). */
export type ClientNotification =
  | { status: 'sent' | 'failed' | 'scheduled'; message_id: Uuid | null; failure_reason: string | null }
  | { status: 'not_sent'; reason: string }
/** 409 SCHEDULE_CONFLICT details: id, type and subject are null for appointments the user cannot see (« Occupé »). */
export interface ScheduleConflict {
  id: Uuid | null
  type: AppointmentType | null
  subject: string | null
  starts_at: string
  ends_at: string
}

// ── Quote sending, SMS conversations, automatic follow-ups (backend PRs #5–#8) ──
export type MessageDirection = 'inbound' | 'outbound'
export type MessageStatus = 'scheduled' | 'sent' | 'delivered' | 'failed' | 'received' | 'cancelled'

/** POST /quotes/:id/send */
export interface SendQuoteBody {
  channels: MessageChannel[]
  /** A stored client PDF of the quote; default: the latest one. */
  document_id?: Uuid
}
export interface ApiSentMessage {
  id: Uuid
  conversation_id: Uuid | null
  channel: MessageChannel
  status: MessageStatus
  to_address: string | null
  subject: string | null
  body: string | null
  document_id: Uuid | null
  sent_at: string | null
  failure_reason: string | null
  created_at: string
}
/** 201 (sent), 202 (pending: a provider did not answer) and the details of a 502 SEND_FAILED. */
export interface SendQuoteResult {
  sent: boolean
  pending: boolean
  /** The client's link to the quote (same for every send; each open is counted). */
  portal_url: string
  messages: ApiSentMessage[]
}

/** A thread of the SMS inbox: the contact (client, else lead) and the latest message. */
export interface ApiConversation {
  id: Uuid
  company_id: Uuid
  client_id: Uuid | null
  lead_id: Uuid | null
  first_name: string | null
  last_name: string | null
  organization_name: string | null
  phone: string | null
  unread_count: number
  last_message_at: string | null
  activity_at: string
  last_message_body: string | null
  last_message_direction: MessageDirection | null
  last_message_status: MessageStatus | null
}
export interface ApiConversationMessage {
  id: Uuid
  conversation_id: Uuid
  direction: MessageDirection
  channel: MessageChannel
  purpose: MessagePurpose
  sender_type: 'user' | 'system' | 'contact' | string
  sender_user_id: Uuid | null
  status: MessageStatus
  from_address: string | null
  to_address: string | null
  subject: string | null
  /** Plain text: show it as text, never as HTML. */
  body: string | null
  quote_id: Uuid | null
  sent_at: string | null
  delivered_at: string | null
  failure_reason: string | null
  /** « Programmer »: when a scheduled SMS goes out (status scheduled until then). */
  scheduled_for?: string | null
  created_at: string
  sender_first_name: string | null
  sender_last_name: string | null
}

export type FollowUpStopReason = 'accepted_at_office' | 'cancelled_by_user' | 'client_replied' | 'quote_deleted' | 'refused' | 'signed'
export type QuoteFollowUpState = MessageStatus | 'waiting' | 'stopped' | 'inactive' | 'planned' | 'missed'
export interface ApiQuoteFollowUpStep {
  step_id: Uuid
  offset_days: number
  channel: MessageChannel
  /** null until the quote is sent */
  due_at: string | null
  state: QuoteFollowUpState
  message_id: Uuid | null
  sent_at: string | null
  failure_reason: string | null
}
/** GET /quotes/:id/follow-ups */
export interface ApiQuoteFollowUps {
  quote_id: Uuid
  first_sent_at: string | null
  stopped_at: string | null
  stop_reason: FollowUpStopReason | null
  steps: ApiQuoteFollowUpStep[]
}

/** PATCH /companies/:id/sending: only the fields sent change; null clears one. */
export type UpdateCompanySendingBody = Partial<{ twilio_phone: string | null; email_from: string | null }>

/** A company's lead stage (GET /companies/:id/lead-stages). key is what leads.stage holds; custom stages are c_…. */
export interface ApiLeadStage {
  id: Uuid
  key: string
  label: string
  /** #rrggbb */
  color: string
  sort_order: number
  /** Built-in: renamed, recoloured and moved, never deleted. */
  is_system: boolean
  /** Leads on the stage that the caller sees. */
  lead_count: number
}

/** A company's setting for a quote status (GET /companies/:id/quote-statuses). The list is the system's (no « none »). */
export interface ApiQuoteStatusSetting {
  key: QuoteStatus
  label: string
  /** #rrggbb */
  color: string
  sort_order: number
  /** A quote moved into the status has its follow-ups stopped for good. */
  stops_follow_ups: boolean
  /** signed, refused, completed, paid: the switch is always on. */
  is_closed: boolean
  /** Quotes in the status that the caller sees. */
  quote_count: number
}

// ── Calendar sync (Google busy times) ─────────────────────────────
export type CalendarProviderName = 'google'
/** GET /calendar-connections: a user's connected calendar. error: the last read failed (retried); revoked: connect again. */
export interface ApiCalendarConnection {
  id: Uuid
  user_id: Uuid
  provider: CalendarProviderName
  account_email: string | null
  status: 'active' | 'error' | 'revoked'
  last_synced_at: string | null
  last_success_at?: string | null
  last_error: string | null
  created_at: string
}
export interface ApiCalendarConnections {
  /** The calendar services this server offers (empty until the OAuth keys are configured). */
  providers: CalendarProviderName[]
  connections: ApiCalendarConnection[]
}
/** GET /calendar-busy-times: times only, never a title. */
export interface ApiCalendarBusyTime {
  user_id: Uuid
  provider: CalendarProviderName
  starts_at: string
  ends_at: string
}
