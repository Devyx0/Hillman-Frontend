/**
 * Calendar-area data: work days of signed jobs (jours de travaux), rep absences, appointment extras and the
 * connection of each user's Google calendar (mock). Every write calls `commit()` from
 * the store so screens using `useStore()` re-render.
 *
 * Day numbers are absolute day indexes from Sunday 18 October 2026 (0 = dim. 18 oct., 2 = today,
 * 7 = dim. 25 oct.), the same convention as `Appointment.day` and `Job.startDay` in mock.ts.
 */
import { APPOINTMENTS, CLIENTS, JOBS, QUOTES, type Appointment, type CompanyId, type Job, type Quote } from './mock'
import { commit, quoteByNo } from './store'
import { depositStep, quoteSchedule } from './quote-builder'
import { API_MODE } from '../api/config'

// ── Dates ───────────────────────────────────────────────────────────────────
const pad2 = (n: number) => String(n).padStart(2, '0')
/**
 * The agenda's time zone: the companies are in Québec, so appointments show at Québec time whatever the device's
 * zone (an 8 h visit is 8 h for everyone, also on a laptop set to another zone).
 */
export const AGENDA_TZ = 'America/Toronto'
const tzFormat = new Intl.DateTimeFormat('en-CA', { timeZone: AGENDA_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
/** Wall-clock date and time of an instant in the agenda's zone. */
export function agendaClock(at: Date | number = Date.now()) {
  const p = Object.fromEntries(tzFormat.formatToParts(at).map((x) => [x.type, x.value]))
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: Number(p.minute), s: Number(p.second) }
}
/** Minutes the agenda's zone is ahead of UTC at an instant (-300 in winter, -240 in summer). */
function agendaOffset(ts: number) {
  const c = agendaClock(ts)
  return Math.round((Date.UTC(c.y, c.m - 1, c.d, c.h, c.min, c.s) - Math.floor(ts / 1000) * 1000) / 60000)
}
/** The instant of a wall-clock time in the agenda's zone, as ISO 8601 with its offset ("2026-12-07T09:00:00-05:00"). */
export function agendaInstant(y: number, m: number, d: number, h: number, min: number): string {
  const wall = Date.UTC(y, m - 1, d, h, min)
  let off = agendaOffset(wall - agendaOffset(wall) * 60000)
  // Around a clock change the first guess can be an hour off: settle on the offset of the result.
  off = agendaOffset(wall - off * 60000)
  const sign = off >= 0 ? '+' : '-'
  const a = Math.abs(off)
  const w = new Date(wall)
  return `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}T${pad2(w.getUTCHours())}:${pad2(w.getUTCMinutes())}:00${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`
}

/**
 * Day 0 of the calendar. Demo data: Sunday 18 October 2026 (today = day 2). With the backend: the Sunday of the
 * current week in Québec, so « today » is the real date there (day 0–6) and the agenda opens on this week.
 */
/** Today's day of the week in Québec (0 = Sunday). */
const QC_DOW = API_MODE ? (() => {
  const c = agendaClock()
  return new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay()
})() : 0
const BASE = API_MODE
  ? (() => {
      const c = agendaClock()
      return { y: c.y, m: c.m - 1, d: c.d - QC_DOW }
    })()
  : { y: 2026, m: 9, d: 18 }
/** Day index of today. */
export const TODAY_DAY = API_MODE ? QC_DOW : 2
/** The current hour (decimal) in the agenda's zone. */
export const agendaNowHour = () => {
  const c = agendaClock()
  return c.h + c.min / 60
}

/** Calendar date for a day index. */
export const dayDate = (day: number) => new Date(BASE.y, BASE.m, BASE.d + day, 12)
/** "2026-10-21" for a day index. */
export const dayIso = (day: number) => {
  const d = dayDate(day)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}
/** Day index for "2026-10-21" (or a datetime-local "2026-10-21T09:30"). */
export const dayFromIso = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Math.round((new Date(y, m - 1, d, 12).getTime() - dayDate(0).getTime()) / 86400000)
}
/** Hour as a decimal from a datetime-local value ("…T13:30" → 13.5). */
export const hourFromIso = (iso: string) => {
  const [h, min] = (iso.split('T')[1] ?? '0:0').split(':').map(Number)
  return h + (min || 0) / 60
}
/** datetime-local value for a day index and decimal hour. */
export const isoAt = (day: number, hour: number) => `${dayIso(day)}T${pad2(Math.floor(hour))}:${pad2(Math.round((hour % 1) * 60))}`

// ── Jobs (jours de travaux) ─────────────────────────────────────────────────
/** Job + fields the mock `Job` type doesn't carry yet. */
export type JobRecord = Job & {
  /** Quote id when the job was created from a signed quote. */
  quoteId?: string
  /** Scheduling note (access, parking…), printed on the work order. */
  notes?: string
  /** API mode: the crew doing the work (« P. Simard »). */
  crew?: string
  /** API mode: full street address (job site, else client, else lead). */
  address?: string
  /** API mode: who the job is for (the client, else the lead), so the calendar card can open their page. */
  clientId?: string
  leadId?: string
}

export const MATERIAL_STATUSES = ['À commander', 'Commandés', 'Livrés']
/** Stages of a job; "À planifier" means signed but not on the calendar yet. */
export const JOB_STAGES = ['À planifier', 'Planifié', 'En cours', 'Terminé', 'Facturé', 'Payé']

/**
 * Colour of a work day on the work calendar: the company's colour, except Toitures Hillman's red (it reads as a
 * warning on a planning grid), which becomes a soft blue there. Badges elsewhere keep the company colour.
 */
export const workTone = (company: string, tone: string) => (company === 'toit' ? 'bg-data-2 text-data-2-ink border-data-2-edge' : tone)

export const jobById = (id?: string) => JOBS.find((j) => j.id === id) as JobRecord | undefined
export const jobQuote = (j: Job): Quote | undefined => QUOTES.find((q) => q.no === j.quoteNo)
export const isScheduled = (j: Job) => j.startDay !== undefined

/** "F. Paradis" from a client, like the JOBS seed. */
const shortClient = (clientId: string) => {
  const c = CLIENTS.find((x) => x.id === clientId)
  return c ? (c.company ?? `${c.first[0]}. ${c.last}`) : '—'
}

export interface UnscheduledItem {
  key: string
  job?: JobRecord
  quote?: Quote
  company: CompanyId
  client: string
  city: string
  quoteNo: string
  work: string
  amount: number
}

/** Signed work not on the calendar: JOBS "À planifier" + signed quotes without any job. */
export function unscheduledWork(inScope: (company: CompanyId) => boolean): UnscheduledItem[] {
  const jobs = (JOBS as JobRecord[])
    .filter((j) => !isScheduled(j) && j.stage === 'À planifier' && inScope(j.company))
    .map((j) => ({ key: j.id, job: j, company: j.company, client: j.client, city: j.city, quoteNo: j.quoteNo, work: j.work, amount: j.amount }))
  const withJob = new Set(JOBS.map((j) => j.quoteNo))
  const quotes = QUOTES.filter((q) => q.status === 'Signé' && !withJob.has(q.no) && inScope(q.company)).map((q) => ({
    key: q.id,
    quote: q,
    company: q.company,
    client: shortClient(q.clientId),
    city: q.city,
    quoteNo: q.no,
    work: q.workType,
    amount: q.amount,
  }))
  return [...jobs, ...quotes]
}

export interface ScheduleInput {
  jobId?: string
  quoteId?: string
  startDay: number
  days: number
  weather?: string
  materials: string
  deposit: boolean
  notes?: string
}

/** Puts a job on the calendar (work days linked to its quote). Updates the job, or creates it from a signed quote. */
export function scheduleJob(input: ScheduleInput): JobRecord | undefined {
  const patch = {
    startDay: input.startDay,
    days: Math.max(1, input.days),
    weather: input.weather || undefined,
    materials: input.materials,
    deposit: input.deposit,
    notes: input.notes || undefined,
  }
  let job = jobById(input.jobId)
  if (job) {
    Object.assign(job, patch, job.stage === 'À planifier' ? { stage: 'Planifié' } : {})
  } else {
    const q = QUOTES.find((x) => x.id === input.quoteId)
    if (!q) return
    job = { id: 'j' + Date.now(), quoteId: q.id, quoteNo: q.no, client: shortClient(q.clientId), city: q.city, company: q.company, amount: q.amount, stage: 'Planifié', work: q.workType, ...patch }
    JOBS.push(job)
  }
  commit()
  return job
}

export function updateJob(id: string, patch: Partial<JobRecord>) {
  const j = jobById(id)
  if (j) Object.assign(j, patch)
  commit()
}

/** Takes a job off the calendar; it goes back to "À planifier". */
export function unscheduleJob(id: string) {
  const j = jobById(id)
  if (!j) return
  j.startDay = undefined
  j.stage = 'À planifier'
  commit()
}

// ── Absences ────────────────────────────────────────────────────────────────
export const ABSENCE_REASONS = ['Congé', 'Vacances', 'Maladie', 'Formation', 'Autre']

/** A rep's absence: shown as "Non dispo" in their calendar and blocks booking. */
export interface Absence {
  id: string
  /** REPS id. */
  repId: string
  day: number
  /** Number of consecutive days. */
  days: number
  /** Partial day: hours (decimal). Omitted = full day. */
  start?: number
  end?: number
  reason: string
  note?: string
}

export const ABSENCES: Absence[] = [
  { id: 'ab2', repId: 'dps', day: 4, days: 1, reason: 'Congé' },
  { id: 'ab3', repId: 'pau', day: 3, days: 1, start: 13, end: 17, reason: 'Autre', note: 'Rendez-vous médical' },
  { id: 'ab5', repId: 'plc', day: 9, days: 3, reason: 'Vacances' },
]

export const absenceOn = (a: Absence, day: number) => day >= a.day && day < a.day + a.days

export function addAbsence(input: Omit<Absence, 'id'>): Absence {
  const a = { ...input, id: 'ab' + Date.now() }
  ABSENCES.push(a)
  commit()
  return a
}

export function updateAbsence(id: string, patch: Partial<Absence>) {
  const a = ABSENCES.find((x) => x.id === id)
  if (a) Object.assign(a, patch)
  commit()
}

export function removeAbsence(id: string) {
  const i = ABSENCES.findIndex((x) => x.id === id)
  if (i >= 0) ABSENCES.splice(i, 1)
  commit()
}

// ── Appointments ────────────────────────────────────────────────────────────
/** Appointment + booking details the mock type doesn't carry yet. */
export type AppointmentRecord = Appointment & {
  /** "Confirmation + rappel la veille" (default on). */
  reminder?: boolean
  /** Name, address, phone… typed in the booking form. */
  notes?: string
  /** API mode: full street address (job site, else client, else lead). */
  address?: string
}

// ── External calendar (Google) ──────────────────────────────────────────────
export type CalendarProvider = 'google'
export const PROVIDER_LABEL: Record<CalendarProvider, string> = { google: 'Google Agenda' }

export interface CalendarLink {
  /** Rep id of the user (Account.repId). */
  repId: string
  provider: CalendarProvider
  email: string
  status: 'connecte' | 'erreur'
  /** Local datetime "2026-10-20T07:45". */
  lastSync: string
  error?: string
}

export const CALENDAR_LINKS: CalendarLink[] = [
  { repId: 'jph', provider: 'google', email: 'jp@groupehillman.com', status: 'connecte', lastSync: '2026-10-20T07:45' },
  { repId: 'plc', provider: 'google', email: 'pierre-luc@signaturegouttieres.com', status: 'connecte', lastSync: '2026-10-20T06:58' },
  { repId: 'dps', provider: 'google', email: 'dominic.plourde@gmail.com', status: 'erreur', lastSync: '2026-10-14T18:20', error: "L'autorisation a expiré. Reconnectez le compte." },
]

/** Busy time imported from a connected external calendar (titles stay private). */
export interface BusyBlock {
  id: string
  repId: string
  day: number
  start: number
  end: number
  /** The calendar it was read from (server busy times carry it; demo blocks use the rep's link). */
  provider?: CalendarProvider
}

export const BUSY_BLOCKS: BusyBlock[] = [
  { id: 'bb1', repId: 'jph', day: 3, start: 14, end: 15.5 },
  { id: 'bb2', repId: 'jph', day: 5, start: 8, end: 12 },
  { id: 'bb3', repId: 'plc', day: 4, start: 15, end: 17 },
  { id: 'bb4', repId: 'plc', day: 1, start: 12, end: 13 },
  { id: 'bb5', repId: 'dps', day: 2, start: 15, end: 16 },
]

export const calendarLink = (repId?: string) => CALENDAR_LINKS.find((l) => l.repId === repId)
/** With the server, BUSY_BLOCKS holds what GET /calendar-busy-times returned (only connected calendars have any). */
export const BUSY_SOURCE = { server: false }
/** Busy blocks shown/used only while the rep's calendar is connected. */
export const busyBlocksFor = (repId: string) => (BUSY_SOURCE.server || calendarLink(repId)?.status === 'connecte' ? BUSY_BLOCKS.filter((b) => b.repId === repId) : [])

const nowLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function connectCalendar(repId: string, provider: CalendarProvider, email: string) {
  const existing = calendarLink(repId)
  const link: CalendarLink = { repId, provider, email, status: 'connecte', lastSync: nowLocal() }
  if (existing) Object.assign(existing, link, { error: undefined })
  else CALENDAR_LINKS.push(link)
  if (!BUSY_BLOCKS.some((b) => b.repId === repId)) {
    // Mock import: a couple of busy blocks from the external calendar.
    BUSY_BLOCKS.push({ id: 'bb' + Date.now(), repId, day: 3, start: 15, end: 16.5 }, { id: 'bb' + (Date.now() + 1), repId, day: 4, start: 8, end: 9.5 })
  }
  commit()
}

export function syncCalendar(repId: string) {
  const l = calendarLink(repId)
  if (l) Object.assign(l, { lastSync: nowLocal(), status: 'connecte', error: undefined })
  commit()
}

export function disconnectCalendar(repId: string) {
  const i = CALENDAR_LINKS.findIndex((l) => l.repId === repId)
  if (i >= 0) CALENDAR_LINKS.splice(i, 1)
  commit()
}

// ── Conflicts ───────────────────────────────────────────────────────────────
const overlaps = (s1: number, e1: number, s2: number, e2: number) => s1 < e2 && s2 < e1

/** What already occupies a rep between `start` and `end` on `day`. */
export function repConflicts(repId: string, day: number, start: number, end: number, excludeId?: string) {
  return {
    appointments: (APPOINTMENTS as AppointmentRecord[]).filter((a) => a.repId === repId && a.id !== excludeId && a.day === day && a.type !== 'Non dispo' && overlaps(a.start, a.end, start, end)),
    unavailable: (APPOINTMENTS as AppointmentRecord[]).filter((a) => a.repId === repId && a.id !== excludeId && a.day === day && a.type === 'Non dispo' && overlaps(a.start, a.end, start, end)),
    absences: ABSENCES.filter((a) => a.repId === repId && absenceOn(a, day) && overlaps(a.start ?? 0, a.end ?? 24, start, end)),
    busy: busyBlocksFor(repId).filter((b) => b.day === day && overlaps(b.start, b.end, start, end)),
  }
}

// ── Deposit ─────────────────────────────────────────────────────────────────
/**
 * Whether the job's quote uses a payment schedule with a deposit. Gutters (100 % at end of work) has none,
 * so the job drawer and the scheduling drawer never show a deposit state for it.
 */
export function jobHasDeposit(job: { quoteNo: string; company: string }): boolean {
  const q = quoteByNo(job.quoteNo)
  if (!q) return job.company !== 'sg'
  return !!depositStep(quoteSchedule(q))
}

/**
 * Québec statutory holidays of a year, as "YYYY-MM-DD" → name (QA #6: not offered when booking). New Year's Day, Good
 * Friday, Patriots' Day (Monday before May 25), Saint-Jean-Baptiste, Canada Day, Labour Day, Thanksgiving, Christmas.
 */
export function quebecHolidays(year: number): Record<string, string> {
  const iso = (m: number, d: number) => `${year}-${pad2(m)}-${pad2(d)}`
  const nthMonday = (m: number, n: number) => {
    const first = new Date(Date.UTC(year, m - 1, 1)).getUTCDay()
    return 1 + ((8 - first) % 7) + (n - 1) * 7
  }
  // Easter (anonymous Gregorian algorithm), then Good Friday.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  const goodFriday = new Date(Date.UTC(year, month - 1, day - 2))
  const may25 = new Date(Date.UTC(year, 4, 25)).getUTCDay()
  const patriots = 25 - (may25 === 1 ? 7 : (may25 + 6) % 7)
  return {
    [iso(1, 1)]: 'Jour de l’An',
    [iso(goodFriday.getUTCMonth() + 1, goodFriday.getUTCDate())]: 'Vendredi saint',
    [iso(5, patriots)]: 'Journée nationale des patriotes',
    [iso(6, 24)]: 'Fête nationale',
    [iso(7, 1)]: 'Fête du Canada',
    [iso(9, nthMonday(9, 1))]: 'Fête du Travail',
    [iso(10, nthMonday(10, 2))]: 'Action de grâce',
    [iso(12, 25)]: 'Noël',
  }
}

/** Name of the Québec holiday on "YYYY-MM-DD", or undefined. */
export const holidayOn = (isoDate: string) => quebecHolidays(Number(isoDate.slice(0, 4)))[isoDate.slice(0, 10)]
