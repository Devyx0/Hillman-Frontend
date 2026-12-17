/**
 * Each company's lead stages from the server (GET /companies/:id/lead-stages, set in Paramètres → Statuts): their
 * names, colours, order, and the stages the company added. The Leads board, the list tabs and the lead's stage menu
 * are built from them. Demo, or when the server cannot give them: the ten built-in stages (data/pipeline).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import * as api from '../api/endpoints'
import { API_MODE } from '../api/config'
import { STAGE_FR } from '../api/mappers'
import type { ApiLeadStage, LeadStage } from '../api/types'
import { companyUuid } from './api-sync'
import type { CompanyId, Lead } from './mock'
import { PIPELINE_COLUMNS, leadColumn, type PipelineColumn } from './pipeline'
import { leadStage } from './leads'
import { leadStageKey, styleColor, styleLabel } from './status-style'
import { commit } from './store'
import { getLang, t } from '../i18n'

/** Built-in stages that follow the lead's quotes (set by the server, never by hand). */
export const QUOTE_STAGE_KEYS = ['quote_created', 'quote_sent', 'follow_up_required', 'signed', 'refused']
/**
 * The leads list shows leads only: a lead a quote drives (Soumission créée … Refusé) is on the quotes board, so those
 * stages are not tabs there, and the server leaves those leads out (leads_only). The kanban keeps every stage. Demo: unchanged.
 */
export const leadBoardColumns = <C extends { id: string }>(columns: C[]): C[] => (API_MODE ? columns.filter((c) => !QUOTE_STAGE_KEYS.includes(c.id)) : columns)
/** Closed stages, folded on the board until opened. */
const FOLDABLE = ['refused', 'disqualified']

type Entry = { status: 'loading' } | { status: 'error' } | { status: 'ready'; stages: ApiLeadStage[] }
const entries = new Map<CompanyId, Entry>()

let version = 0
const listeners = new Set<() => void>()
const emit = () => {
  version++
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function load(company: CompanyId, force = false) {
  if (!API_MODE) return
  const known = entries.get(company)
  if (!force && known && known.status !== 'error') return
  const id = companyUuid(company)
  if (!id) return
  entries.set(company, { status: 'loading' })
  api.listLeadStages(id).then(
    (stages) => setCompanyStages(company, stages),
    (e) => {
      console.warn('Loading the lead stages failed', e)
      entries.set(company, { status: 'error' })
      emit()
    },
  )
}

/** Stages saved in Paramètres (or read again): every screen shows them at once. */
export function setCompanyStages(company: CompanyId, stages: ApiLeadStage[]) {
  entries.set(company, { status: 'ready', stages: [...stages].sort((a, b) => a.sort_order - b.sort_order) })
  emit()
  commit()
}

/** Sign-out / another user: read again. */
export function clearLeadStages() {
  entries.clear()
  emit()
}

const stagesOf = (company: CompanyId) => {
  const e = entries.get(company)
  return e?.status === 'ready' ? e.stages : undefined
}
/** The company's stage for a key (undefined: not loaded, or demo). */
export const serverStage = (company: CompanyId, key: string) => stagesOf(company)?.find((s) => s.key === key)

const builtIn = (key: string) => PIPELINE_COLUMNS.find((c) => c.id === key)
/** Name shown: a built-in stage not renamed follows the UI language (the server keeps the French name). */
const nameOf = (s: ApiLeadStage) => (s.is_system && s.label === STAGE_FR[s.key as LeadStage] ? t(s.label) : s.label)

function toColumn(s: ApiLeadStage): PipelineColumn {
  const base = builtIn(s.key)
  return {
    id: s.key,
    // The lead status a built-in stage shows as (Nouveau…); a company's own stage is known by its key.
    key: STAGE_FR[s.key as LeadStage] ?? s.key,
    label: nameOf(s),
    color: s.color,
    hint: base?.hint ?? 'Étape de la compagnie',
    manual: !QUOTE_STAGE_KEYS.includes(s.key),
    foldable: FOLDABLE.includes(s.key),
  }
}

/**
 * The board's columns for these companies, in the first company's order; the stages the other companies added come
 * after, before the closed ones. `ready` is false while the server's lists are being read.
 */
export function useLeadStageColumns(companies: CompanyId[]): { ready: boolean; columns: PipelineColumn[] } {
  const v = useSyncExternalStore(subscribe, () => version)
  const key = companies.join(',')
  useEffect(() => {
    for (const c of companies) load(c)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!API_MODE) return { ready: true, columns: PIPELINE_COLUMNS }
    const states = companies.map((c) => entries.get(c))
    const ready = companies.length > 0 && states.every((e) => e && e.status !== 'loading')
    const lists = companies.map(stagesOf).filter((s): s is ApiLeadStage[] => !!s)
    // Not available (no company, or every read failed): the built-in stages.
    if (!lists.length) return { ready, columns: PIPELINE_COLUMNS }
    // The first company sets the order; stages the others added follow; closed stages last, like the built-in board.
    const seen = new Set<string>()
    const all: PipelineColumn[] = []
    for (const list of lists)
      for (const s of list) {
        if (seen.has(s.key)) continue
        seen.add(s.key)
        all.push(toColumn(s))
      }
    return { ready, columns: [...all.filter((c) => !c.foldable), ...all.filter((c) => c.foldable)] }
  }, [key, v, getLang()]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The stage key of a lead (its column on the board). */
export const leadStageId = (lead: Lead): string => (API_MODE && lead.stageKey ? lead.stageKey : leadColumn(lead))

/** Name and colour shown for a lead's stage: the company's (server), else the built-in ones. */
export function leadStageStyle(lead: Lead): { name: string; color?: string } {
  const s = API_MODE ? serverStage(lead.company, leadStageId(lead)) : undefined
  if (s) return { name: nameOf(s), color: s.color }
  const key = leadStageKey(leadStage(lead))
  return { name: styleLabel('lead', key), color: styleColor('lead', key) }
}

/** Name and colour of a built-in stage (by its French status) for a company. */
export function stageStyleFor(company: CompanyId, frKey: string): { name: string; color?: string } {
  const apiKey = Object.entries(STAGE_FR).find(([, v]) => v === frKey)?.[0]
  const s = API_MODE && apiKey ? serverStage(company, apiKey) : undefined
  return s ? { name: nameOf(s), color: s.color } : { name: styleLabel('lead', frKey), color: styleColor('lead', frKey) }
}

/** The stages a company added (set by hand), in order: shown in the lead's stage menu. */
export function useCustomStages(company: CompanyId | undefined): ApiLeadStage[] {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    if (company) load(company)
  }, [company])
  return (company && stagesOf(company)?.filter((s) => !s.is_system)) || []
}
