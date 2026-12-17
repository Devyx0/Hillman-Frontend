/**
 * The crews of the work agenda: the names written on the companies' work days (crew_label, free text), from
 * GET /companies/:id/crews. Read when the work agenda opens, so a crew typed on a work day shows up next time.
 * Only crews with a work day in the last 90 days or ahead are offered.
 */
import { useEffect, useState } from 'react'
import * as api from '../api/endpoints'
import { API_MODE } from '../api/config'
import { companyUuid } from './api-sync'
import type { CompanyId } from './mock'

/** How the server compares crews: case and outer spaces ignored. */
export const crewKey = (name: string | null | undefined) => (name ?? '').trim().toLowerCase()

/** Crews with no work day in this many days (Logicia's history has hundreds of names) are left out of the picker. */
const RECENT_DAYS = 90

/** The current crews of these companies (one entry per name), most recently used first. Empty in demo mode. */
export function useCrews(companies: CompanyId[], enabled = true): string[] {
  const [names, setNames] = useState<string[]>([])
  const key = companies.join(',')
  useEffect(() => {
    if (!API_MODE || !enabled) return
    let live = true
    const ids = companies.map((c) => companyUuid(c)).filter((x): x is string => !!x)
    Promise.all(ids.map((id) => api.listCrews(id).catch(() => [])))
      .then((lists) => {
        if (!live) return
        const since = Date.now() - RECENT_DAYS * 864e5
        const rows = lists
          .flat()
          .filter((r) => Date.parse(r.last_work_day_at) >= since)
          .sort((a, b) => b.last_work_day_at.localeCompare(a.last_work_day_at))
        const seen = new Set<string>()
        setNames(rows.filter((r) => !seen.has(crewKey(r.name)) && !!seen.add(crewKey(r.name))).map((r) => r.name))
      })
    return () => {
      live = false
    }
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  return names
}
