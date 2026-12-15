/**
 * API mode: the agenda on the server (GET/POST/PATCH /appointments), cached in the agenda's collections:
 * - visits (estimation, inspection, signature, client revisit) → APPOINTMENTS,
 * - absences (type « unavailable ») → ABSENCES,
 * - work days (type « work_day », on a signed quote, with a crew) → JOBS.
 * Day numbers follow data/calendar.ts (day 0 = Sunday of the current week); times are the device's local time.
 * The agenda is loaded week by week (93 days at most per request) as the user navigates.
 */
import * as api from '../api/endpoints'
import { ApiError } from '../api/http'
import type { ApiAppointment, AppointmentBody, AppointmentType, ScheduleConflict, Uuid } from '../api/types'
import { APPOINTMENTS, JOBS, type Appointment, type CompanyId } from './mock'
import { ABSENCES, TODAY_DAY, agendaClock, agendaInstant, dayDate, dayFromIso, type Absence, type JobRecord } from './calendar'
import { REF, cacheLead, companySlug, companyUuid, ensureRep } from './api-sync'
import { commit } from './store'
import { toNum } from '../api/mappers'

// ── Types and time ───────────────────────────────────────────────────────────
const TYPE_FR: Partial<Record<AppointmentType, string>> = { estimation: 'Estimation', inspection: 'Inspection', signature: 'Signature', client_revisit: 'Revoir le client' }
const TYPE_API: Record<string, AppointmentType> = { Estimation: 'estimation', Inspection: 'inspection', Signature: 'signature', 'Revoir le client': 'client_revisit' }
/** Visit types the API knows (the booking form offers these in API mode). */
export const API_VISIT_TYPES = Object.keys(TYPE_API)

const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0')
/** "2026-12-07T09:00:00-05:00" for a day index and a decimal hour, at Québec time (AGENDA_TZ). */
export function instant(day: number, hour: number): string {
  const d = dayDate(day)
  // hour 24 (an absence ending at midnight) rolls over to the next day
  const whole = Math.floor(hour) + Math.round((hour % 1) * 60) / 60
  const extra = Math.floor(whole / 24)
  const next = extra ? dayDate(day + extra) : d
  const h = whole - extra * 24
  return agendaInstant(next.getFullYear(), next.getMonth() + 1, next.getDate(), Math.floor(h), Math.round((h % 1) * 60))
}
/** Day index and decimal hour of an instant, at Québec time. */
function dayHour(iso: string) {
  const c = agendaClock(new Date(iso))
  return { day: dayFromIso(`${c.y}-${pad(c.m)}-${pad(c.d)}`), hour: c.h + c.min / 60 }
}

const personName = (p: { first_name: string | null; last_name: string | null; organization_name?: string | null } | null) =>
  p ? p.organization_name || `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() : ''

// ── Rows → agenda collections ────────────────────────────────────────────────
function toVisit(r: ApiAppointment): Appointment {
  const s = dayHour(r.starts_at)
  const e = dayHour(r.ends_at)
  return {
    id: r.id,
    repId: r.assigned_user_id ?? '',
    day: s.day,
    start: s.hour,
    // A visit running past midnight shows until the end of its first day.
    end: e.day === s.day ? e.hour : 24,
    // The subject is « Ville, Type » by default: the agenda shows the city and the title side by side.
    title: r.city && r.subject.startsWith(`${r.city},`) ? r.subject.slice(r.city.length + 1).trim() : r.subject,
    city: r.city ?? '',
    address: r.address ?? undefined,
    type: TYPE_FR[r.type] ?? 'Estimation',
    quoteNo: r.quote?.display_number,
    clientId: r.client_id ?? undefined,
    leadId: r.lead_id ?? undefined,
    status: r.status,
    companyId: companySlug(r.company_id),
    ...(r.description ? { notes: r.description } : {}),
  } as Appointment
}

function toAbsence(r: ApiAppointment): Absence {
  const s = dayHour(r.starts_at)
  const e = dayHour(r.ends_at)
  const fullDays = s.hour === 0 && e.hour === 0
  return {
    id: r.id,
    repId: r.assigned_user_id ?? '',
    day: s.day,
    days: Math.max(1, fullDays ? e.day - s.day : e.day - s.day + 1),
    ...(fullDays ? {} : { start: s.hour, end: e.day === s.day ? e.hour : 24 }),
    reason: r.subject,
    ...(r.description ? { note: r.description } : {}),
  }
}

function toJob(r: ApiAppointment, prev?: JobRecord): JobRecord {
  const s = dayHour(r.starts_at)
  const e = dayHour(r.ends_at)
  const lastDay = e.hour === 0 ? e.day - 1 : e.day
  return {
    // Fields with no API (materials, deposit, weather) stay as set on this device.
    materials: prev?.materials ?? 'À commander',
    deposit: prev?.deposit ?? false,
    weather: prev?.weather,
    id: r.id,
    quoteId: r.quote_id ?? undefined,
    quoteNo: r.quote?.display_number ?? '—',
    client: personName(r.client) || personName(r.lead) || '—',
    clientId: r.client_id ?? undefined,
    leadId: r.client_id ? undefined : (r.lead_id ?? undefined),
    city: r.city ?? '',
    address: r.address ?? undefined,
    company: companySlug(r.company_id) ?? 'toit',
    startDay: s.day,
    days: Math.max(1, lastDay - s.day + 1),
    amount: r.quote ? toNum(r.quote.total_amount) : 0,
    stage: r.status === 'completed' ? 'Terminé' : s.day <= TODAY_DAY && lastDay >= TODAY_DAY ? 'En cours' : 'Planifié',
    work: r.subject,
    notes: r.description ?? undefined,
    crew: r.crew_label ?? undefined,
  }
}

/** Put one row in its collection (replacing an older copy anywhere). */
function applyRow(r: ApiAppointment) {
  removeId(r.id)
  if (r.status === 'cancelled') return
  if (r.rep && r.assigned_user_id) ensureRep(r.assigned_user_id, r.rep.first_name, r.rep.last_name, companySlug(r.company_id))
  if (r.type === 'work_day') JOBS.push(toJob(r, prevJobs.get(r.id)))
  else if (r.type === 'unavailable') ABSENCES.push(toAbsence(r))
  else APPOINTMENTS.push(toVisit(r))
}
const prevJobs = new Map<string, JobRecord>()
function removeId(id: string) {
  for (const list of [APPOINTMENTS, ABSENCES, JOBS] as { id: string }[][]) {
    const i = list.findIndex((x) => x.id === id)
    if (i >= 0) {
      if (list === (JOBS as { id: string }[])) prevJobs.set(id, JOBS[i] as JobRecord)
      list.splice(i, 1)
    }
  }
}

// ── Loading by week ──────────────────────────────────────────────────────────
const loadedWeeks = new Set<number>()
const inflight = new Map<string, Promise<void>>()
let generation = 0

/** Forget the agenda (sign-out, another user). */
export function resetAgenda() {
  generation++
  loadedWeeks.clear()
  inflight.clear()
  prevJobs.clear()
  checkedQuotes.clear()
  APPOINTMENTS.splice(0, APPOINTMENTS.length)
  ABSENCES.splice(0, ABSENCES.length)
  JOBS.splice(0, JOBS.length)
}

async function loadWeeks(w0: number, w1: number) {
  const key = `${w0}:${w1}`
  const running = inflight.get(key)
  if (running) return running
  const gen = generation
  const p = (async () => {
    const from = w0 * 7
    const to = (w1 + 1) * 7
    const rows = await api.listAppointments({ from: instant(from, 0), to: instant(to, 0) })
    if (gen !== generation) return
    // Everything overlapping the range is replaced by the server's copy.
    const overlaps = (start: number, end: number) => start < to && end >= from
    for (let i = APPOINTMENTS.length - 1; i >= 0; i--) if (overlaps(APPOINTMENTS[i].day, APPOINTMENTS[i].day)) APPOINTMENTS.splice(i, 1)
    for (let i = ABSENCES.length - 1; i >= 0; i--) if (overlaps(ABSENCES[i].day, ABSENCES[i].day + ABSENCES[i].days - 1)) ABSENCES.splice(i, 1)
    for (let i = JOBS.length - 1; i >= 0; i--) {
      const j = JOBS[i]
      if (j.startDay !== undefined && overlaps(j.startDay, j.startDay + j.days - 1)) {
        prevJobs.set(j.id, j as JobRecord)
        JOBS.splice(i, 1)
      }
    }
    for (const r of rows) applyRow(r)
    for (let w = w0; w <= w1; w++) loadedWeeks.add(w)
    commit()
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** Load the weeks covering [fromDay, toDay] that are not loaded yet (13 weeks per request at most). */
export async function ensureAgenda(fromDay: number, toDay: number) {
  if (!REF.me) return
  const first = Math.floor(fromDay / 7)
  const last = Math.floor(toDay / 7)
  const missing: number[] = []
  for (let w = first; w <= last; w++) if (!loadedWeeks.has(w)) missing.push(w)
  const chunks: [number, number][] = []
  for (const w of missing) {
    const c = chunks[chunks.length - 1]
    if (c && w === c[1] + 1 && w - c[0] < 13) c[1] = w
    else chunks.push([w, w])
  }
  await Promise.all(chunks.map(([a, b]) => loadWeeks(a, b)))
}

/** After sign-in / refresh: the weeks around today (last week to eight weeks ahead), from the server. */
export async function reloadAgenda() {
  loadedWeeks.clear()
  await ensureAgenda(TODAY_DAY - 7, TODAY_DAY + 56)
}

// ── Work days of a quote (« À planifier ») ───────────────────────────────────
/**
 * Signed quotes whose work days fall outside the loaded weeks would look unplanned: GET /appointments?quote=…
 * &kind=work_day (no date range needed) puts their work days in JOBS, which hides them from « À planifier ».
 * One request per quote, once per session (a cancel / plan on this device updates JOBS directly).
 * Value: true once checked (also after an error, so the quote can still be planned), else the running request.
 */
const checkedQuotes = new Map<string, true | Promise<void>>()
/** Check the work days of these quotes (the ones « À planifier » shows); already checked ones are skipped. */
export function ensureQuoteWorkDays(quoteIds: string[]) {
  if (!REF.me) return
  const gen = generation
  for (const id of quoteIds) {
    if (checkedQuotes.has(id)) continue
    const p = api.listAppointments({ quote: id, kind: 'work_day' }).then(
      (rows) => {
        if (gen !== generation) return
        for (const r of rows) if (r.type === 'work_day') applyRow(r)
        checkedQuotes.set(id, true)
        commit()
      },
      () => {
        if (gen !== generation) return
        checkedQuotes.set(id, true)
        commit()
      },
    )
    checkedQuotes.set(id, p)
  }
}
/** True while the work days of a quote are being checked. */
export const quoteWorkDaysPending = (quoteId: string) => {
  const v = checkedQuotes.get(quoteId)
  return v !== undefined && v !== true
}

// ── Writes ───────────────────────────────────────────────────────────────────
/** 409 SCHEDULE_CONFLICT: the rep is already busy. `conflicts` without id/type/subject are « Occupé ». */
export class ScheduleConflictError extends Error {
  readonly conflicts: ScheduleConflict[]
  constructor(message: string, conflicts: ScheduleConflict[]) {
    super(message)
    this.conflicts = conflicts
  }
}
async function write(run: () => Promise<ApiAppointment>) {
  try {
    const row = await run()
    applyRow(row)
    commit()
    return row
  } catch (e) {
    if (e instanceof ApiError && e.code === 'SCHEDULE_CONFLICT') {
      throw new ScheduleConflictError(e.message, ((e.details as { conflicts?: ScheduleConflict[] } | undefined)?.conflicts ?? []))
    }
    throw e
  }
}
/** « 9 h 00 – 10 h 00 · Toit plat » (or « Occupé ») for a conflict, for the booking warning. */
export function conflictLabel(c: ScheduleConflict) {
  const s = dayHour(c.starts_at)
  const e = dayHour(c.ends_at)
  const hm = (h: number) => `${Math.floor(h)} h ${pad(Math.round((h % 1) * 60))}`
  return { when: `${hm(s.hour)} – ${hm(e.hour)}`, what: c.subject ?? null, sameDay: s.day === e.day, day: s.day }
}

/** The company an entry with no quote / client / lead belongs to: the rep's (or the selected) company. */
function companyFor(repId: string, scope?: string): Uuid | undefined {
  for (const [slug, reps] of REF.reps) if (reps.some((r) => r.id === repId)) return companyUuid(slug)
  if (scope && scope !== 'all') return companyUuid(scope)
  return REF.me?.memberships.length === 1 ? REF.me.memberships[0].company_id : undefined
}

export interface VisitInput {
  editingId?: string
  repId: string
  day: number
  start: number
  end: number
  /** French type label (Estimation, Inspection, Signature, Revoir le client). */
  type: string
  subject?: string
  description?: string
  quoteId?: string
  clientId?: string
  leadId?: string
  scope?: string
  force?: boolean
}

/** Book or edit a visit. Throws ScheduleConflictError when the rep is busy (resend with force: true). */
export async function saveVisit(v: VisitInput) {
  const body: AppointmentBody = {
    type: TYPE_API[v.type] ?? 'estimation',
    starts_at: instant(v.day, v.start),
    ends_at: instant(v.day, Math.max(v.end, v.start + 0.25)),
    assigned_user_id: v.repId || undefined,
    ...(v.subject?.trim() ? { subject: v.subject.trim() } : {}),
    description: v.description?.trim() || null,
    ...(v.force ? { force: true } : {}),
  }
  const linked = v.quoteId || v.clientId || v.leadId
  const row = await write(() =>
    v.editingId
      ? api.updateAppointment(v.editingId, { ...body, quote_id: v.quoteId ?? null })
      : api.createAppointment({
          ...body,
          type: body.type!,
          starts_at: body.starts_at!,
          ends_at: body.ends_at!,
          ...(v.quoteId ? { quote_id: v.quoteId } : {}),
          ...(v.clientId && !v.quoteId ? { client_id: v.clientId } : {}),
          ...(v.leadId && !v.quoteId ? { lead_id: v.leadId } : {}),
          ...(!linked ? { company_id: companyFor(v.repId, v.scope) } : {}),
        }),
  )
  // A visit on a new / contacted / qualified lead moves it to « RDV réservé »: refresh the lead.
  if (row.lead_id) void api.getLead(row.lead_id).then(cacheLead, () => undefined)
  return row
}

/**
 * Move a visit (drag and drop on the calendar): only its slot, and its rep when dropped in another rep's column.
 * Nothing else is sent, so the type, subject, notes and links stay as they are. Throws ScheduleConflictError when the
 * rep is busy (resend with force: true).
 */
export function moveVisit(m: { id: string; day: number; start: number; end: number; repId?: string; force?: boolean }) {
  return write(() =>
    api.updateAppointment(m.id, {
      starts_at: instant(m.day, m.start),
      ends_at: instant(m.day, m.end),
      ...(m.repId ? { assigned_user_id: m.repId } : {}),
      ...(m.force ? { force: true } : {}),
    }),
  )
}

/** Cancel (not delete) an appointment, an absence or a work day. */
export async function cancelAppointment(id: string) {
  const row = await api.updateAppointment(id, { status: 'cancelled' })
  applyRow(row)
  commit()
}

export interface AbsenceInput {
  editingId?: string
  repId: string
  day: number
  days: number
  start?: number
  end?: number
  reason: string
  note?: string
  scope?: string
}
export async function saveAbsence(a: AbsenceInput) {
  const partial = a.start !== undefined && a.end !== undefined
  const body: AppointmentBody = {
    starts_at: instant(a.day, partial ? a.start! : 0),
    ends_at: partial ? instant(a.day + a.days - 1, a.end!) : instant(a.day + a.days, 0),
    assigned_user_id: a.repId,
    subject: a.reason,
    description: a.note?.trim() || null,
    force: true, // an absence is recorded even over existing bookings (they are reviewed separately)
  }
  return write(() => (a.editingId ? api.updateAppointment(a.editingId, body) : api.createAppointment({ ...body, type: 'unavailable', starts_at: body.starts_at!, ends_at: body.ends_at!, company_id: companyFor(a.repId, a.scope) })))
}

export interface WorkDaysInput {
  jobId?: string
  quoteId?: string
  startDay: number
  days: number
  crew?: string
  notes?: string
  materials?: string
  deposit?: boolean
  weather?: string
}
/** Plan (or move) the work days of a signed quote: 7 h on the first day to 17 h on the last. Admin / coordination. */
export async function saveWorkDays(w: WorkDaysInput) {
  const body: AppointmentBody = {
    starts_at: instant(w.startDay, 7),
    ends_at: instant(w.startDay + Math.max(1, w.days) - 1, 17),
    crew_label: w.crew?.trim() || null,
    description: w.notes?.trim() || null,
  }
  const existing = w.jobId ? JOBS.find((j) => j.id === w.jobId) : undefined
  const row = await write(() => (existing ? api.updateAppointment(existing.id, body) : api.createAppointment({ ...body, type: 'work_day', starts_at: body.starts_at!, ends_at: body.ends_at!, quote_id: w.quoteId! })))
  // Local-only details of the job (no API yet).
  const job = JOBS.find((j) => j.id === row.id)
  if (job) Object.assign(job, { materials: w.materials ?? job.materials, deposit: w.deposit ?? job.deposit, weather: w.weather || undefined })
  commit()
  return job as JobRecord | undefined
}

/** The current company for an entry (for screens showing the company of an appointment). */
export const appointmentCompany = (a: Appointment): CompanyId | undefined => a.companyId
