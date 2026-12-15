/**
 * Each company's quote statuses from the server (GET /companies/:id/quote-statuses, set in Paramètres → Statuts): the
 * name, colour and order of the system's statuses, and which ones stop the follow-ups. The list itself is fixed.
 *
 * Every status badge and menu shows the quote's company's names and colours (styleLabel / styleColor, given the
 * company), else those of the company shown top-left (the first of the user's companies for « all »). The order and
 * the follow-up switch of that company are applied to STATUS_DEFS (filters, menus, the change-status dialog).
 * Demo, or before the server answers: the built-in ones.
 */
import { useEffect } from 'react'
import * as api from '../api/endpoints'
import { API_MODE } from '../api/config'
import { STATUS_FR } from '../api/mappers'
import type { ApiQuoteStatusSetting } from '../api/types'
import { companyUuid } from './api-sync'
import type { CompanyId } from './mock'
import { STATUS_DEFS } from './settings'
import { setServerQuoteStyle, type StatusStyle } from './status-style'
import { commit } from './store'
import { t } from '../i18n'

type Entry = { status: 'loading' } | { status: 'error' } | { status: 'ready'; list: ApiQuoteStatusSetting[] }
const entries = new Map<CompanyId, Entry>()
/** The company whose order and names apply when a quote's company is not given. */
let active: CompanyId | undefined
/** STATUS_DEFS as built in (demo / before the server answers). */
const BUILT_IN = STATUS_DEFS.map((d) => ({ ...d }))

const listOf = (company?: string) => {
  const e = company ? entries.get(company as CompanyId) : undefined
  return e?.status === 'ready' ? e.list : undefined
}
/** The French status shown in the app for a server key. */
const frOf = (s: ApiQuoteStatusSetting) => STATUS_FR[s.key]
/** Name shown: a status not renamed follows the UI language (the server keeps the French name). */
const nameOf = (s: ApiQuoteStatusSetting) => (s.label === frOf(s) ? t(s.label) : s.label)

setServerQuoteStyle((fr: string, company?: string): StatusStyle | undefined => {
  if (!API_MODE) return undefined
  const s = (listOf(company) ?? listOf(active))?.find((x) => frOf(x) === fr)
  return s ? { label: nameOf(s), color: s.color } : undefined
})

/** Order and follow-up switch of the active company on STATUS_DEFS (in place: every screen reads it). */
function applyActive() {
  const list = listOf(active)
  if (!list) {
    STATUS_DEFS.splice(0, STATUS_DEFS.length, ...BUILT_IN.map((d) => ({ ...d })))
    return
  }
  const ordered = [...list].sort((a, b) => a.sort_order - b.sort_order)
  const defs = ordered.flatMap((s) => {
    const d = BUILT_IN.find((x) => x.name === frOf(s))
    return d ? [{ ...d, stopsFollowUps: s.stops_follow_ups }] : []
  })
  // Anything the server does not list keeps its place at the end.
  STATUS_DEFS.splice(0, STATUS_DEFS.length, ...defs, ...BUILT_IN.filter((d) => !defs.some((x) => x.name === d.name)).map((d) => ({ ...d })))
}

function load(company: CompanyId) {
  if (!API_MODE) return
  const known = entries.get(company)
  if (known && known.status !== 'error') return
  const id = companyUuid(company)
  if (!id) return
  entries.set(company, { status: 'loading' })
  api.listQuoteStatuses(id).then(
    (list) => setCompanyQuoteStatuses(company, list),
    (e) => {
      console.warn('Loading the quote statuses failed', e)
      entries.set(company, { status: 'error' })
    },
  )
}

/** Statuses read or saved (Paramètres): every screen shows them at once. */
export function setCompanyQuoteStatuses(company: CompanyId, list: ApiQuoteStatusSetting[]) {
  entries.set(company, { status: 'ready', list })
  if (company === active) applyActive()
  commit()
}

/** Sign-out / another user. */
export function clearQuoteStatuses() {
  entries.clear()
  gen++
  applyActive()
}
/** Bumped on sign-in / sign-out: the shell reads the statuses again. */
let gen = 0

/**
 * Reads the statuses of the companies shown and makes the first one active. Called once, in the app shell, with the
 * company chosen top-left (or the user's companies for « all »).
 */
export function useQuoteStatusSync(companies: CompanyId[]) {
  const key = `${companies.join(',')}|${gen}`
  useEffect(() => {
    if (!API_MODE) return
    if (active !== companies[0] || !listOf(active)) {
      active = companies[0]
      applyActive()
      commit()
    }
    for (const c of companies) load(c)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
}
