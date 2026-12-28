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
import type { ApiAppointment, ApiCalendarBusyTime, ApiCalendarConnections, ApiFollowUpStep, AppointmentBody, AppointmentType, ClientNotification, ScheduleConflict, Uuid } from '../api/types'
import { APPOINTMENTS, JOBS, type Appointment, type CompanyId } from './mock'
import { ABSENCES, BUSY_BLOCKS, BUSY_SOURCE, CALENDAR_LINKS, TODAY_DAY, agendaClock, agendaInstant, dayDate, dayFromIso, type Absence, type JobRecord } from './calendar'
import { REF, cacheLead, companySlug, companyUuid, ensureRep } from './api-sync'
import { commit } from './store'
import { formatPhone, toNum } from '../api/mappers'
import { formatHour } from '../lib/utils'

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
    person: personName(r.client) || personName(r.lead) || undefined,
    personPhone: formatPhone(r.client?.phone ?? r.client?.alternate_phone ?? r.lead?.phone ?? null) || undefined,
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
  // Busy times come from the server (connected Google calendars), never the demo's.
  BUSY_SOURCE.server = true
  BUSY_BLOCKS.splice(0, BUSY_BLOCKS.length)
  CALENDAR_LINKS.splice(0, CALENDAR_LINKS.length)
  calendarInfo = undefined
}

/** A busy time cut into one block per agenda day (a block never crosses midnight). */
function busyBlocks(b: ApiCalendarBusyTime, i: number) {
  const s = dayHour(b.starts_at)
  const e = dayHour(b.ends_at)
  const out: { id: string; repId: string; day: number; start: number; end: number; provider: ApiCalendarBusyTime['provider'] }[] = []
  for (let d = s.day; d <= e.day; d++) {
    const start = d === s.day ? s.hour : 0
    const end = d === e.day ? e.hour : 24
    if (end > start) out.push({ id: `busy-${b.user_id}-${b.starts_at}-${i}-${d}`, repId: b.user_id, day: d, start, end, provider: b.provider })
  }
  return out
}

/** The server's calendar sync: offered providers and the signed-in user's connections (read once). */
let calendarInfo: Promise<ApiCalendarConnections | null> | undefined
export function calendarSyncInfo(refresh = false) {
  if (!calendarInfo || refresh) calendarInfo = api.listCalendarConnections().catch(() => null)
  return calendarInfo
}

async function loadWeeks(w0: number, w1: number) {
  const key = `${w0}:${w1}`
  const running = inflight.get(key)
  if (running) return running
  const gen = generation
  const p = (async () => {
    const from = w0 * 7
    const to = (w1 + 1) * 7
    // Busy times of the connected calendars (best effort: none when calendar sync is not set up).
    const [rows, busy] = await Promise.all([
      api.listAppointments({ from: instant(from, 0), to: instant(to, 0) }),
      api.listCalendarBusyTimes({ from: instant(from, 0), to: instant(to, 0) }).catch(() => [] as ApiCalendarBusyTime[]),
    ])
    if (gen !== generation) return
    for (let i = BUSY_BLOCKS.length - 1; i >= 0; i--) if (BUSY_BLOCKS[i].day >= from && BUSY_BLOCKS[i].day < to) BUSY_BLOCKS.splice(i, 1)
    busy.forEach((b, i) => BUSY_BLOCKS.push(...busyBlocks(b, i).filter((x) => x.day >= from && x.day < to)))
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
  // QA #49: the UI language's time format (10:00 AM in English, 10 h 00 in French).
  const hm = (h: number) => formatHour(h)
  return { when: `${hm(s.hour)} – ${hm(e.hour)}`, what: c.subject ?? null, sameDay: s.day === e.day, day: s.day }
}

/**
 * The company an entry with no quote / client / lead belongs to: the selected company first (QA #51: a rep of both
 * companies booked from Signature Gouttières went to Toitures), else the rep's.
 */
function companyFor(repId: string, scope?: string): Uuid | undefined {
  if (scope && scope !== 'all') return companyUuid(scope)
  const mine = [...REF.reps].filter(([, reps]) => reps.some((r) => r.id === repId))
  if (mine.length === 1) return companyUuid(mine[0][0])
  if (REF.me?.memberships.length === 1) return REF.me.memberships[0].company_id
  // A rep of both companies seen from « Toutes les compagnies »: their first company, as before (the server needs one).
  return mine.length ? companyUuid(mine[0][0]) : undefined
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
      ? api.updateAppointment(v.editingId, { ...body, quote_id: v.quoteId ?? null, ...(!v.quoteId && !v.leadId ? { client_id: v.clientId ?? null } : {}) })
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
/** Cancel an appointment; `notify` also texts the client (else the lead) in their thread (#32). */
export async function cancelAppointment(id: string, notify?: { message?: string }): Promise<ClientNotification | undefined> {
  const row = await api.updateAppointment(id, { status: 'cancelled', ...(notify ? { notify_client: true, ...(notify.message?.trim() ? { notify_message: notify.message.trim() } : {}) } : {}) })
  applyRow(row)
  commit()
  return row.client_notification
}

/** The company's active appointment reminders (follow-up steps with trigger « appointment »), read once per company. */
const reminderSteps = new Map<Uuid, Promise<ApiFollowUpStep[]>>()
export function appointmentReminderSteps(company: CompanyId | undefined): Promise<ApiFollowUpStep[]> | undefined {
  const uuid = companyUuid(company)
  if (!uuid) return undefined
  let p = reminderSteps.get(uuid)
  if (!p) {
    p = api.listFollowUpSteps(uuid).then((steps) => steps.filter((s) => s.trigger === 'appointment' && s.is_active).sort((a, b) => a.offset_days - b.offset_days))
    p.catch(() => reminderSteps.delete(uuid))
    reminderSteps.set(uuid, p)
  }
  return p
}
/** Forget the cached reminders (after Paramètres › Suivis automatiques is saved). */
export const clearReminderSteps = () => reminderSteps.clear()

/**
 * #35: the appointments an absence would overlap, asked to the server for any dates (not only the loaded weeks).
 * The conflicts endpoint takes 31 days at most, so a long absence is checked in slices. Other absences are left out.
 */
export async function absenceConflicts(a: { repIds: string[]; day: number; days: number; start?: number; end?: number; editingId?: string }) {
  const partial = a.start !== undefined && a.end !== undefined
  const from = new Date(instant(a.day, partial ? a.start! : 0)).getTime()
  const to = new Date(partial ? instant(a.day + a.days - 1, a.end!) : instant(a.day + a.days, 0)).getTime()
  const SLICE = 31 * 86_400_000
  const slices: { repId: string; starts_at: string; ends_at: string }[] = []
  for (const repId of a.repIds) for (let s = from; s < to; s += SLICE) slices.push({ repId, starts_at: new Date(s).toISOString(), ends_at: new Date(Math.min(to, s + SLICE)).toISOString() })
  // Every rep and slice at once (an absence for the whole team would otherwise wait on each in turn).
  const results = await Promise.all(slices.map((x) => api.appointmentConflicts({ user_id: x.repId, starts_at: x.starts_at, ends_at: x.ends_at, ...(a.editingId ? { exclude_id: a.editingId } : {}) }).then((r) => ({ repId: x.repId, list: r.conflicts }))))
  const out: { repId: string; conflict: ScheduleConflict }[] = []
  for (const { repId, list } of results) for (const c of list) if (c.type !== 'unavailable' && !out.some((o) => o.repId === repId && o.conflict.starts_at === c.starts_at && o.conflict.id === c.id)) out.push({ repId, conflict: c })
  return out.sort((x, y) => x.conflict.starts_at.localeCompare(y.conflict.starts_at))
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
