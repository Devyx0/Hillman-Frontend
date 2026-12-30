import { LEADS, QUOTES, type CompanyId } from './mock'
import { localDate } from '../api/mappers'
import { QUOTE_STAGE, leadStage } from './leads'
import type { LeadStage } from '../api/types'
import { API_MODE } from '../api/config'

const daysSince = (iso?: string) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5)) : 0)

/** The board's columns are the lead stages (GET /pipeline/summary counts them under the same names). */
export type PipelineColumnId = LeadStage | (string & {})

export interface PipelineColumn {
  id: PipelineColumnId
  /** The lead status shown (its name and colour can be changed in Paramètres → Statuts). */
  key: string
  hint: string
  /** Set by hand: a card can be dropped here. The quote stages follow the lead's quotes (set by the server). */
  manual: boolean
  /** Folded away until « Afficher » (closed leads). */
  foldable?: boolean
  /** API mode: the company's name and colour for the stage (Paramètres → Statuts). */
  label?: string
  color?: string
}

/** Kanban columns: every lead stage, in funnel order (the same order as leadStage(); « Non qualifié » last). */
export const PIPELINE_COLUMNS: PipelineColumn[] = [
  { id: 'new', key: 'Nouveau', hint: 'Demande reçue, pas encore contacté', manual: true },
  { id: 'contacted', key: 'Contacté', hint: 'Premier contact fait', manual: true },
  { id: 'qualified', key: 'Qualifié', hint: 'Projet et budget confirmés', manual: true },
  { id: 'appointment_booked', key: 'RDV réservé', hint: 'Estimation au calendrier', manual: true },
  { id: 'quote_created', key: 'Soumission créée', hint: 'Pas encore envoyée au client', manual: false },
  { id: 'quote_sent', key: 'Soumission envoyée', hint: 'En attente de la réponse du client', manual: false },
  { id: 'follow_up_required', key: 'Relance requise', hint: 'À rappeler · rappel courriel en erreur', manual: false },
  { id: 'signed', key: 'Signé (client)', hint: 'Le lead est devenu client', manual: false },
  { id: 'refused', key: 'Refusé', hint: 'Toutes ses soumissions sont refusées', manual: false, foldable: true },
  { id: 'disqualified', key: 'Non qualifié', hint: 'Hors du suivi', manual: true, foldable: true },
]
/** leadStage() index → column (-1: « Non qualifié »). */
const columnAt = (stage: number): PipelineColumnId => (stage < 0 ? 'disqualified' : PIPELINE_COLUMNS[stage].id)
/** The stage (column id) of a lead: the server's key when known (a stage the company added has its own column). */
const stageOf = (lead: { stageKey?: string }) => (API_MODE ? lead.stageKey : undefined)
/** The stage (column id) of a lead. */
export const leadColumn = (lead: Parameters<typeof leadStage>[0]) => stageOf(lead) ?? columnAt(leadStage(lead))
export const columnById = (id: PipelineColumnId, columns: PipelineColumn[] = PIPELINE_COLUMNS) => columns.find((c) => c.id === id)

/** Quote statuses that close a quote (no longer open). */
const SIGNED = ['Signé', 'Terminé', 'Payé']

export interface Deal {
  id: string
  name: string
  company: CompanyId
  /** The lead's quotes that count for its column (signed ones once signed, refused ones once refused, else the open ones). */
  amount: number
  /** Their numbers, shown on the card. */
  quoteNos: string[]
  repId: string
  /** Days on its current stage. */
  days: number
  /** When the lead entered its current stage (ms; 0 when unknown): newest first in a column. */
  since: number
  col: PipelineColumnId
  work: string
  ai?: boolean
}

/**
 * One card per lead (no quote cards). Call it on every store change (`useStore`). With the server, `leads` are the
 * cards the board read (a page per column), and cards carry no quote amounts: the quote list does not say which lead a
 * quote came from, and reading every quote for that is what the board no longer does (the header totals come from
 * GET /pipeline/summary instead).
 */
export function buildDeals(leads: typeof LEADS = LEADS): Deal[] {
  // The lead's quotes. The quote list does not say which lead a quote came from (no lead_id there), so a lead with a
  // client takes that client's quotes dated on or after the lead came in; a quote that knows its lead goes to it.
  const byLead = new Map<string, typeof QUOTES>()
  const byClient = new Map<string, typeof QUOTES>()
  const add = (map: Map<string, typeof QUOTES>, key: string, q: (typeof QUOTES)[number]) => {
    const list = map.get(key) ?? []
    list.push(q)
    map.set(key, list)
  }
  for (const q of API_MODE ? [] : QUOTES) {
    const lead = (q as { leadId?: string }).leadId ?? LEADS.find((l) => (l as { quoteId?: string }).quoteId === q.id)?.id
    if (lead) add(byLead, lead, q)
    else if (q.clientId) add(byClient, q.clientId, q)
  }
  const quotesOf = (l: (typeof LEADS)[number]) => {
    const own = byLead.get(l.id) ?? []
    // QA #16: the Québec calendar day of the timestamp (its first 10 characters are the UTC day, a day ahead after 19 h).
    const since = localDate(l.receivedAt)
    const clientId = (l as { clientId?: string }).clientId
    const client = clientId ? (byClient.get(clientId) ?? []).filter((q) => q.company === l.company && (!since || q.date >= since)) : []
    return [...own, ...client]
  }
  return leads.map((l, i) => {
    const col = columnAt(leadStage(l))
    const quotes = (!API_MODE && leadStage(l) >= QUOTE_STAGE ? quotesOf(l) : []).filter((q) =>
      col === 'signed' ? SIGNED.includes(q.status) : col === 'refused' ? q.status === 'Refusé' : !SIGNED.includes(q.status) && q.status !== 'Refusé',
    )
    return {
      id: l.id,
      name: l.name,
      company: l.company,
      amount: quotes.reduce((n, q) => n + q.amount, 0),
      quoteNos: quotes.map((q) => q.no),
      repId: l.repId ?? (API_MODE ? '' : DEFAULT_REP[l.company]),
      // Days on its current stage (since the last stage change; the lead's creation if the server gives no date).
      days: API_MODE || l.stageChangedAt ? daysSince(l.stageChangedAt ?? l.receivedAt) : i < 4 ? 0 : 1 + (i % 3),
      since: Date.parse(l.stageChangedAt ?? l.receivedAt ?? '') || 0,
      col,
      work: API_MODE ? l.message : l.aiSummary.split('·')[0].trim(),
      ai: l.channel === 'Agent IA',
    }
  })
}

/** Default rep per company (mockup: `_3`). */
const DEFAULT_REP: Record<CompanyId, string> = { toit: 'jph', sg: 'plc', reno: 'pau' }

export type AmountRange = 'all' | 'lt2' | '2-10' | '10-25' | 'gt25'

/** Amount filter options (mockup: `H3`). */
export const AMOUNT_RANGES: { value: AmountRange; label: string }[] = [
  { value: 'all', label: 'Tous les montants' },
  { value: 'lt2', label: 'Moins de 2 000 $' },
  { value: '2-10', label: '2 000 – 10 000 $' },
  { value: '10-25', label: '10 000 – 25 000 $' },
  { value: 'gt25', label: 'Plus de 25 000 $' },
]

/** Mockup: `G3`. */
export const inAmountRange = (amount: number, range: AmountRange) =>
  range === 'all' || (range === 'lt2' && amount < 2000) || (range === '2-10' && amount >= 2000 && amount < 10000) || (range === '10-25' && amount >= 10000 && amount < 25000) || (range === 'gt25' && amount >= 25000)

/** Colour of the "days in stage" chip (mockup: `U3`). */
export function ageTone(days: number) {
  return days <= 3 ? 'text-tone-good-ink bg-tone-good-soft' : days <= 10 ? 'text-tone-warn-ink bg-tone-warn-soft' : 'text-tone-critical-ink bg-tone-critical-soft'
}
