/** Leads list filters: the values and the matching rule (UI in components/lead-filters.tsx). */
import { TODAY, type Lead } from '../data/mock'

export interface LeadFilterValues {
  /** '' = everyone; 'none' = unassigned; otherwise a rep id. */
  owner: string
  /** Received within the last N days ('' = any time). */
  received: '' | '1' | '7' | '30' | '90'
  source: string
  city: string
  company: string
}
export const EMPTY_LEAD_FILTERS: LeadFilterValues = { owner: '', received: '', source: '', city: '', company: '' }

export const RECEIVED_LABEL: Record<Exclude<LeadFilterValues['received'], ''>, string> = {
  '1': "Aujourd'hui",
  '7': '7 derniers jours',
  '30': '30 derniers jours',
  '90': '90 derniers jours',
}

/** YYYY-MM-DD the lead came in (API: its timestamp in local time; demo: the « received » text). */
function receivedDay(l: Lead): string {
  if (l.receivedAt) {
    const d = new Date(l.receivedAt)
    if (!Number.isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  return (l.received ?? '').slice(0, 10)
}
const daysAgo = (day: string) => Math.round((new Date(TODAY + 'T12:00').getTime() - new Date(day + 'T12:00').getTime()) / 864e5)

export function leadMatches(l: Lead, f: LeadFilterValues): boolean {
  if (f.owner === 'none' ? !!l.repId : f.owner && l.repId !== f.owner) return false
  if (f.received) {
    const day = receivedDay(l)
    if (!day || daysAgo(day) >= Number(f.received)) return false
  }
  if (f.source && l.channel !== f.source) return false
  if (f.city && l.city !== f.city) return false
  if (f.company && l.company !== f.company) return false
  return true
}

export const activeCount = (f: LeadFilterValues) => Object.values(f).filter(Boolean).length

