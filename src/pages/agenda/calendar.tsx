/**
 * Agenda calendar pieces: week / day / month views, rep columns and the
 * "Jours de travaux" band (scheduled work days of signed jobs, each linked to its quote).
 * Day numbers are absolute indexes from dim. 18 oct. 2026 (see data/calendar.ts).
 */
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Ban, CalendarOff, CalendarRange, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react'
import { RepAvatar } from '../../components/ui'
import { inScope, useApp } from '../../context/AppContext'
import { useAccess } from '../../auth/access'
import { APPOINTMENTS, JOBS, REPS, clientById, companyById, fullName, repById } from '../../data/mock'
import { leadById } from '../../data/leads'
import { ABSENCES, PROVIDER_LABEL, workTone, TODAY_DAY, agendaNowHour, busyBlocksFor, calendarLink, dayDate, dayFromIso, isScheduled, type AppointmentRecord, type JobRecord } from '../../data/calendar'
import { cn, formatHour } from '../../lib/utils'
import { getLang, t } from '../../i18n'
import { API_MODE } from '../../api/config'
import { useCalendarDrag } from './drag'

export const DAY_ABBR = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.']
export const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Day index of "today" (demo: mardi 20 oct.; with the backend: the real date). */
export const TODAY_INDEX = TODAY_DAY
export const DAY_START = 7
export const DAY_END = 18
/** Smallest hour row; on a computer the rows grow so the day fills the screen. */
const BASE_HOUR = 56
/** Smallest row when fitting the day to the screen (a one-hour card still shows its name). */
const MIN_FIT_HOUR = 30
const HourHeight = createContext(BASE_HOUR)
/** Hour height that makes the hours fill the scroll area (at least BASE_HOUR), from its measured height. */
function useFillHours() {
  const ref = useRef<HTMLDivElement>(null)
  const [hour, setHour] = useState(BASE_HOUR)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Computers (lg+): the rows grow or shrink so the whole day (7 h – 18 h) fits the card without scrolling.
    // Phones and tablets keep the 56px rows and scroll.
    const measure = () => {
      const fit = Math.floor((el.clientHeight - 8) / (DAY_END - DAY_START))
      setHour(window.matchMedia('(min-width: 1024px)').matches ? Math.max(MIN_FIT_HOUR, fit) : Math.max(BASE_HOUR, fit))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, hour] as const
}
/** Demo data: the clock is frozen at 9 h 06. */
const DEMO_NOW_HOUR = 9.1

/** The current time at Québec time, like the appointments. */
const currentHour = agendaNowHour
/** The current time as a decimal hour, following the clock (every 30 s) with the backend. */
function useNowHour() {
  const [h, setH] = useState(() => (API_MODE ? currentHour() : DEMO_NOW_HOUR))
  useEffect(() => {
    if (!API_MODE) return
    const id = window.setInterval(() => setH(currentHour()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  return h
}

/** Reps who have a calendar (everyone but the coordinator). */
/** Reps shown in the agenda (read live: with the backend, REPS is loaded after sign-in). */
export const agendaReps = () => REPS.filter((r) => r.id !== 'hpe')

/** Something drawn in a rep column: an appointment, an absence or a busy block from Google Calendar. */
export type CalEvent = AppointmentRecord & { kind?: 'appt' | 'absence' | 'busy'; label?: string; absenceId?: string }

/** Appointments + rep absences + imported busy blocks for the given reps. */
export function calendarEvents(repIds: string[]): CalEvent[] {
  const appts: CalEvent[] = (APPOINTMENTS as AppointmentRecord[]).filter((a) => repIds.includes(a.repId)).map((a) => ({ ...a, kind: 'appt' }))
  const absences: CalEvent[] = ABSENCES.filter((a) => repIds.includes(a.repId)).flatMap((a) =>
    Array.from({ length: a.days }, (_, i) => ({
      id: `abs-${a.id}-${i}`,
      repId: a.repId,
      day: a.day + i,
      start: a.start ?? DAY_START,
      end: a.end ?? DAY_END,
      title: a.reason,
      city: '',
      type: 'Non dispo',
      kind: 'absence' as const,
      label: t(a.reason),
      absenceId: a.id,
    })),
  )
  const busy: CalEvent[] = repIds.flatMap((id) =>
    busyBlocksFor(id).map((b) => ({ id: `busy-${b.id}`, repId: id, day: b.day, start: b.start, end: b.end, title: 'Occupé', city: '', type: 'Non dispo', kind: 'busy' as const, label: t('Occupé · {p}', { p: t(PROVIDER_LABEL[b.provider ?? calendarLink(id)?.provider ?? 'google']) }) })),
  )
  return [...appts, ...absences, ...busy]
}

function EventChip({ a, onClick, style, compact, showRep }: { a: CalEvent; onClick: () => void; style: CSSProperties; compact?: boolean; showRep?: boolean }) {
  const rep = repById(a.repId)
  if (a.type === 'Non dispo') {
    const Icon = a.kind === 'busy' ? CalendarOff : Ban
    const text = a.label ? `${a.label} · ${rep?.first ?? ''}` : t('Non dispo · {name}', { name: rep?.first ?? '' })
    const cls = cn(
      'absolute text-left rounded-md border text-2xs text-ink-mute p-1.5 overflow-hidden bg-[repeating-linear-gradient(135deg,var(--color-sand)_0_6px,var(--color-stone)_6px_12px)]',
      a.kind === 'busy' ? 'border-dashed border-hairline-strong' : 'border-hairline-strong',
    )
    if (a.kind === 'absence')
      return (
        <button style={style} onClick={onClick} className={cn(cls, 'hover:shadow-elevated hover:z-20')} title={text}>
          <Icon className="w-3 h-3 inline mr-1" />
          {text}
        </button>
      )
    return (
      <div style={style} className={cls} title={text}>
        <Icon className="w-3 h-3 inline mr-1" />
        {text}
      </div>
    )
  }
  const who = personOf(a)
  const address = addressOf(a)
  const dnd = useCalendarDrag()
  const draggable = !!dnd?.canDrag(a)
  const moving = dnd?.drag?.id === a.id
  // The card shows who and where; the time is its place in the grid (and in the tooltip).
  return (
    <button
      onClick={onClick}
      onPointerDown={draggable ? (e) => dnd!.begin(e, a, 'grid') : undefined}
      style={style}
      title={[formatHour(a.start), who, rep?.name, address].filter(Boolean).join(' · ')}
      className={cn('absolute text-left rounded-md border-l-[3px] px-1.5 py-1 overflow-hidden hover:shadow-elevated hover:z-20 transition-shadow', showRep && 'pr-6', draggable && 'cursor-grab select-none [-webkit-touch-callout:none]', moving && 'opacity-40 pointer-events-none', `bg-${rep?.color ?? 'data-9'} text-${rep?.color ?? 'data-9'}-ink border-${rep?.color ?? 'data-9'}-ink`)}
    >
      <p className="text-2xs font-bold leading-tight truncate flex items-center gap-1">
        {a.aiBooked && <Sparkles className="w-2.5 h-2.5 shrink-0" aria-label={t("Réservé par l'agent IA")} />}
        <span className="truncate">{who || t(a.title)}</span>
      </p>
      {!compact && address && <p className="text-2xs leading-tight opacity-90 line-clamp-2 break-words mt-0.5">{address}</p>}
      {/* The rep, bottom right, with a thin dark outline so it stands out on the rep's own colour. */}
      {showRep && <RepAvatar id={a.repId} size="xs" className="absolute bottom-1 right-1 w-4 h-4 text-[8px] bg-white/90 ring-1 ring-black/40" />}
    </button>
  )
}

/** City added to a street address when it isn't already in it. */
const withCity = (street: string | undefined, city: string | undefined) => {
  const s = street?.trim()
  if (!s) return city?.trim() ?? ''
  return city && !s.toLowerCase().includes(city.toLowerCase()) ? `${s}, ${city}` : s
}
/** Full address of an appointment: from the backend, else the linked client or lead, else the city. */
export function addressOf(a: CalEvent): string {
  if (a.address) return withCity(a.address, a.city)
  const client = a.clientId ? clientById(a.clientId) : undefined
  if (client) return withCity(`${client.no ?? ''} ${client.street ?? ''}`, client.city)
  const lead = a.leadId ? leadById(a.leadId) : undefined
  if (lead) return withCity(lead.address, lead.city ?? a.city)
  return a.city
}
/** Full address of a job (the city alone without the backend). */
export const jobAddress = (j: JobRecord) => withCity(j.address, j.city)

/** Who the appointment is with: the linked client, the lead it was booked from, or the name typed in the form. */
export function personOf(a: CalEvent): string {
  const client = a.clientId ? clientById(a.clientId) : undefined
  if (client) return client.company && API_MODE ? client.company : fullName(client)
  const lead = a.leadId ? leadById(a.leadId) : undefined
  if (lead) return lead.name
  if (a.person) return a.person
  return a.notes?.split('\n')[0]?.trim() ?? ''
}

/** Packs overlapping appointments into side-by-side lanes. */
function layoutLanes(evts: CalEvent[]) {
  const sorted = [...evts].sort((a, b) => a.start - b.start)
  const out: { a: CalEvent; lane: number; of: number; group: number }[] = []
  let group: { a: CalEvent; lane: number }[] = []
  let groupEnd = -1
  let groupNo = 0
  const flush = () => {
    const of = Math.max(1, ...group.map((g) => g.lane + 1))
    group.forEach((g) => out.push({ ...g, of, group: groupNo }))
    group = []
    groupNo++
  }
  for (const a of sorted) {
    if (a.start >= groupEnd && group.length) flush()
    const taken = new Set(group.filter((g) => g.a.end > a.start).map((g) => g.lane))
    let lane = 0
    while (taken.has(lane)) lane++
    group.push({ a, lane })
    groupEnd = Math.max(groupEnd, a.end)
  }
  flush()
  return out
}

function HourGutter() {
  const HOUR_HEIGHT = useContext(HourHeight)
  return (
    <div className="w-12 shrink-0">
      {Array.from({ length: DAY_END - DAY_START }, (_, i) => (
        // QA #48: a relative nudge, not a negative margin (margins added up, 6 px more each hour).
        <div key={i} style={{ height: HOUR_HEIGHT }} className="relative -top-1.5 text-2xs text-ink-mute tnum text-right pr-2">
          {getLang() === 'en' ? `${(DAY_START + i) % 12 || 12} ${DAY_START + i < 12 ? 'AM' : 'PM'}` : `${DAY_START + i} h`}
        </div>
      ))}
    </div>
  )
}

/** Out-of-hours entries (before 7 h, after 18 h) stay inside the grid, pinned to its edge; the chip shows their time. */
const inGrid = (a: { start: number; end: number }) => {
  const start = Math.min(Math.max(DAY_START, a.start), DAY_END - 0.5)
  return { start, end: Math.max(Math.min(DAY_END, a.end), start + 0.5) }
}

/**
 * One day's column. With `maxLanes` (the week view, every rep in one column), a slot holding more appointments side by
 * side than that shows the first ones and a « +N » chip that opens the day (one column per rep).
 */
function DayColumn({ day, rep, evts, onOpen, today, dot = true, maxLanes, onMore, showRep }: { day: number; rep?: string; evts: CalEvent[]; onOpen: (a: CalEvent) => void; today?: boolean; dot?: boolean; maxLanes?: number; onMore?: () => void; showRep?: boolean }) {
  const HOUR_HEIGHT = useContext(HourHeight)
  const drag = useCalendarDrag()?.drag
  // Where the dragged card would land, when it is over this column.
  const ghost = drag && drag.day === day && (!rep || drag.repId === rep) ? drag : null
  const now = useNowHour()
  const laid = layoutLanes(evts)
  const capped = (of: number) => !!maxLanes && !!onMore && of > maxLanes
  // Per crowded group: the hidden appointments, shown as one « +N » chip in the last lane.
  const hidden = new Map<number, CalEvent[]>()
  for (const x of laid) if (capped(x.of) && x.lane >= maxLanes! - 1) hidden.set(x.group, [...(hidden.get(x.group) ?? []), x.a])
  return (
    <div data-cal-day={day} data-cal-rep={rep} className={cn('relative flex-1 min-w-0 border-l border-hairline grid-bg', today && 'bg-primary-wash/50')} style={{ height: (DAY_END - DAY_START) * HOUR_HEIGHT, backgroundSize: `100% ${HOUR_HEIGHT}px` }}>
      {ghost && (
        <div
          className="absolute left-0.5 right-0.5 z-30 rounded-md border-2 border-dashed border-primary bg-primary-wash shadow-elevated pointer-events-none px-1.5 py-0.5 text-2xs font-bold text-primary-press tnum"
          style={{ top: (ghost.start - DAY_START) * HOUR_HEIGHT + 1, height: Math.max(18, (ghost.end - ghost.start) * HOUR_HEIGHT - 3) }}
        >
          {formatHour(ghost.start)} – {formatHour(ghost.end)}
        </div>
      )}
      {laid.map(({ a, lane, of }) => {
        if (capped(of) && lane >= maxLanes! - 1) return null
        const shown = capped(of) ? maxLanes! : of
        const { start, end } = inGrid(a)
        return (
          <EventChip
            key={a.id}
            a={a}
            onClick={() => onOpen(a)}
            compact={end - start < 1}
            showRep={showRep}
            style={{ top: (start - DAY_START) * HOUR_HEIGHT + 1, height: Math.max(18, (end - start) * HOUR_HEIGHT - 3), left: `calc(${(lane / shown) * 100}% + 2px)`, width: `calc(${100 / shown}% - 4px)` }}
          />
        )
      })}
      {[...hidden].map(([g, list]) => {
        const start = Math.min(...list.map((a) => inGrid(a).start))
        const end = Math.max(...list.map((a) => inGrid(a).end))
        const names = list.map((a) => [formatHour(a.start), personOf(a) || t(a.title)].join(' ')).join('\n')
        return (
          <button
            key={`more-${g}`}
            onClick={onMore}
            title={names}
            className="absolute rounded-md border border-hairline-strong bg-white/90 text-2xs font-bold text-ink-secondary hover:bg-sand hover:shadow-elevated hover:z-20 flex items-start justify-center pt-1"
            style={{ top: (start - DAY_START) * HOUR_HEIGHT + 1, height: Math.max(18, (end - start) * HOUR_HEIGHT - 3), left: `calc(${((maxLanes! - 1) / maxLanes!) * 100}% + 2px)`, width: `calc(${100 / maxLanes!}% - 4px)` }}
          >
            +{list.length}
          </button>
        )
      })}
      {today && now >= DAY_START && now <= DAY_END && (
        // A 1 px line at the same height in every column; the dot is drawn on top of it, centred on the line.
        <div className="absolute left-0 right-0 z-10 h-px bg-tone-critical pointer-events-none" style={{ top: (now - DAY_START) * HOUR_HEIGHT }}>
          {dot && <span className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-tone-critical" />}
        </div>
      )}
    </div>
  )
}

/* ── Jours de travaux band ─────────────────────────────────────────────── */

/** Scheduled jobs in the current company scope overlapping the given days (a rep: only their own quotes' work days). */
export function useScopedJobs(first: number, last: number): JobRecord[] {
  const { scope } = useApp()
  const access = useAccess()
  return (JOBS as JobRecord[]).filter((j) => inScope(scope, j.company) && access.job(j) && isScheduled(j) && j.startDay! <= last && j.startDay! + j.days - 1 >= first)
}

/**
 * Scheduled work days over the given days: one bar per job (click → job drawer), packed into as few
 * rows as possible, coloured by company.
 */
export function JobsBand({ days, onOpenJob }: { days: number[]; onOpenJob: (j: JobRecord) => void }) {
  const first = days[0]
  const last = days[days.length - 1]
  const jobs = useScopedJobs(first, last).sort((a, b) => a.startDay! - b.startDay! || b.days - a.days)
  // Pack bars into rows: a job goes into the first row whose last job has ended.
  const rows: JobRecord[][] = []
  for (const j of jobs) {
    const row = rows.find((r) => r[r.length - 1].startDay! + r[r.length - 1].days <= j.startDay!)
    if (row) row.push(j)
    else rows.push([j])
  }
  const grid = { display: 'grid', gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))`, gridAutoRows: '24px', rowGap: 3 } as const
  const span = (start: number, len: number) => {
    const from = Math.max(first, start)
    const to = Math.min(last, start + len - 1)
    return { gridColumn: `${from - first + 1} / span ${to - from + 1}`, cutLeft: start < first, cutRight: start + len - 1 > last }
  }
  return (
    <div className="border-b border-hairline bg-sand/60">
      <div className="flex items-center gap-1.5 px-2 pt-1.5 text-2xs font-semibold text-ink-mute">
        <CalendarRange className="w-3.5 h-3.5" />
        {t('Jours de travaux')}
      </div>
      {rows.length === 0 && <p className="px-14 py-2 text-2xs text-ink-mute">{t('Aucun travail planifié pour cette période.')}</p>}
      {rows.length > 0 && (
        <div className="flex py-1">
          <div className="w-12 shrink-0" />
          <div className="flex-1 min-w-0" style={grid}>
            {rows.flatMap((row, r) =>
              row.map((j) => {
                const s = span(j.startDay!, j.days)
                const company = companyById(j.company)
                return (
                  <button
                    key={j.id}
                    onClick={() => onOpenJob(j)}
                    style={{ gridColumn: s.gridColumn, gridRow: r + 1 }}
                    className={cn('mx-0.5 rounded px-1.5 text-2xs font-semibold truncate flex items-center gap-1 border text-left hover:shadow-elevated', workTone(company.id, company.tone))}
                    title={`${t(company.short)} · ${j.client} · ${j.quoteNo} · ${t(j.work)}`}
                  >
                    {s.cutLeft && <ChevronLeft className="w-3 h-3 shrink-0 -ml-1" />}
                    <span className="truncate flex-1">
                      {j.client} · {j.quoteNo}
                    </span>
                    {s.cutRight && <ChevronRight className="w-3 h-3 shrink-0 -mr-1" />}
                  </button>
                )
              }),
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Views ─────────────────────────────────────────────────────────────── */

interface ViewProps {
  evts: CalEvent[]
  onOpen: (a: CalEvent) => void
  showJobs: boolean
  onOpenJob: (j: JobRecord) => void
}
/** Side-by-side appointments a week-view day shows before the « +N » chip. */
const WEEK_MAX_LANES = 3

export function WeekView({ weekStart, evts, onOpen, showJobs, onOpenJob, onOpenDay }: ViewProps & { weekStart: number; onOpenDay?: (day: number) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => weekStart + i)
  const inWeek = evts.filter((e) => days.includes(e.day))
  const noAppointments = !inWeek.some((e) => e.type !== 'Non dispo')
  const [gridRef, hour] = useFillHours()
  return (
    <div className="relative lg:h-full">
    <div className="overflow-x-auto lg:h-full">
      <div className="min-w-[760px] sm:min-w-0 lg:h-full lg:flex lg:flex-col">
        <div className="flex border-b border-hairline">
          <div className="w-12 shrink-0" />
          {days.map((d) => {
            const date = dayDate(d)
            return (
              <div key={d} className={cn('flex-1 py-2.5 text-center border-l border-hairline', d === TODAY_INDEX && 'bg-primary-wash/50')}>
                <p className="label-caps">{t(DAY_ABBR[date.getDay()])}</p>
                <p className={cn('text-lg font-semibold tnum mx-auto w-8 h-8 rounded-full flex items-center justify-center', d === TODAY_INDEX ? 'bg-primary text-white' : 'text-ink')}>{date.getDate()}</p>
              </div>
            )
          })}
        </div>
        {showJobs && <JobsBand days={days} onOpenJob={onOpenJob} />}
        <div ref={gridRef} className="relative flex pt-2 max-h-[620px] lg:max-h-none lg:flex-1 lg:min-h-0 overflow-y-auto">
          <HourHeight.Provider value={hour}>
            <HourGutter />
            {days.map((d) => (
              <DayColumn key={d} day={d} today={d === TODAY_INDEX} evts={inWeek.filter((e) => e.day === d)} onOpen={onOpen} maxLanes={WEEK_MAX_LANES} onMore={onOpenDay && (() => onOpenDay(d))} showRep />
            ))}
          </HourHeight.Provider>
        </div>
      </div>
    </div>
      {/* Outside the sideways scroller: centred on the screen on a phone, not on the 760px week. */}
      {noAppointments && (
        <p className="absolute left-1/2 top-40 -translate-x-1/2 z-10 rounded-full bg-white shadow-card px-3 py-1.5 text-xs text-ink-mute whitespace-nowrap">{t('Aucun rendez-vous cette semaine')}</p>
      )}
    </div>
  )
}

/** Rep columns the day view shows side by side; more scroll sideways. */
const DAY_MAX_COLUMNS = 10

export function DayView({ day, evts, reps, onOpen, showJobs, onOpenJob }: ViewProps & { day: number; reps: string[] }) {
  const today = day === TODAY_INDEX
  const [gridRef, hour] = useFillHours()
  const scroller = useRef<HTMLDivElement>(null)
  const extra = Math.max(0, reps.length - DAY_MAX_COLUMNS)
  // Columns not on screen to the right (0 at the end of the scroll): drives the « → N » hint.
  const [hiddenRight, setHiddenRight] = useState(extra)
  const measure = () => {
    const el = scroller.current
    if (!el || !extra) return setHiddenRight(0)
    const colWidth = (el.scrollWidth - 48) / reps.length
    setHiddenRight(Math.max(0, Math.round((el.scrollWidth - el.clientWidth - el.scrollLeft) / colWidth)))
  }
  useEffect(measure, [reps.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative lg:h-full">
      <div ref={scroller} onScroll={measure} className="overflow-x-auto lg:h-full">
        <div
          className={cn('lg:h-full lg:flex lg:flex-col', reps.length > 2 && 'min-w-[760px]')}
          // Past 10 reps, each column keeps a tenth of the width and the rest scroll in from the right.
          style={extra ? { minWidth: `max(760px, calc(3rem + (100% - 3rem) * ${reps.length / DAY_MAX_COLUMNS}))` } : undefined}
        >
          <div className="flex border-b border-hairline">
            <div className="w-12 shrink-0" />
            {reps.map((id) => (
              <div key={id} className="flex-1 py-2.5 px-2 border-l border-hairline flex items-center justify-center gap-2 min-w-0">
                <RepAvatar id={id} size="sm" />
                <span className="text-xs font-semibold text-ink truncate">{repById(id)!.first}</span>
                <span className="text-2xs text-ink-mute tnum">{evts.filter((e) => e.repId === id && e.day === day && e.type !== 'Non dispo').length}</span>
              </div>
            ))}
          </div>
          {showJobs && <JobsBand days={[day]} onOpenJob={onOpenJob} />}
          <div ref={gridRef} className="flex pt-2 max-h-[620px] lg:max-h-none lg:flex-1 lg:min-h-0 overflow-y-auto">
            <HourHeight.Provider value={hour}>
              <HourGutter />
              {reps.map((id, i) => (
                <DayColumn key={id} day={day} rep={id} today={today} dot={i === 0} evts={evts.filter((e) => e.repId === id && e.day === day)} onOpen={onOpen} />
              ))}
            </HourHeight.Provider>
          </div>
        </div>
      </div>
      {hiddenRight > 0 && (
        <>
          <div className="pointer-events-none absolute top-0 right-0 bottom-0 w-16 bg-gradient-to-l from-white to-transparent z-20" />
          <button
            type="button"
            onClick={() => scroller.current?.scrollBy({ left: scroller.current.clientWidth * 0.8, behavior: 'smooth' })}
            className="absolute top-1/2 -translate-y-1/2 right-2 z-30 inline-flex items-center gap-1 rounded-full bg-ink text-white text-xs font-semibold pl-2.5 pr-2 py-1.5 shadow-elevated hover:bg-ink/90"
            aria-label={t('{n} autres représentants à droite', { n: hiddenRight })}
          >
            {t('+{n} représentants', { n: hiddenRight })}
            <ChevronRight className="w-4 h-4" strokeWidth={2.5} />
          </button>
        </>
      )}
    </div>
  )
}

/** The current month with the real appointments (backend). Day cells open that day. */
function RealMonthView({ evts, onPickDay, offset = 0 }: { evts: CalEvent[]; onPickDay: (day: number) => void; offset?: number }) {
  const today = dayDate(TODAY_INDEX)
  const shown = new Date(today.getFullYear(), today.getMonth() + offset, 1, 12)
  const y = shown.getFullYear()
  const m = shown.getMonth()
  const first = new Date(y, m, 1, 12)
  const daysInMonth = new Date(y, m + 1, 0).getDate()
  const lead = first.getDay()
  const cellCount = Math.ceil((lead + daysInMonth) / 7) * 7
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const indexOf = (d: number) => dayFromIso(`${y}-${pad2(m + 1)}-${pad2(d)}`)
  const perDay = new Map<number, CalEvent[]>()
  for (const e of evts) perDay.set(e.day, [...(perDay.get(e.day) ?? []), e])
  const dnd = useCalendarDrag()
  return (
    <div className="p-4 lg:h-full">
      <div className="grid grid-cols-7 lg:grid-rows-[auto] lg:auto-rows-fr lg:h-full gap-px bg-hairline rounded-lg overflow-hidden">
        {DAY_ABBR.map((d) => (
          <div key={d} className="bg-sand label-caps text-center py-2">
            {t(d)}
          </div>
        ))}
        {Array.from({ length: cellCount }, (_, i) => {
          const d = i - lead + 1
          const inMonth = d >= 1 && d <= daysInMonth
          const idx = inMonth ? indexOf(d) : 0
          const dayEvts = inMonth ? (perDay.get(idx) ?? []) : []
          const appts = dayEvts.filter((e) => e.type !== 'Non dispo')
          const off = dayEvts.some((e) => e.kind === 'absence')
          const isToday = inMonth && idx === TODAY_INDEX
          return (
            <button
              key={i}
              onClick={() => onPickDay(idx)}
              disabled={!inMonth}
              data-month-day={inMonth ? idx : undefined}
              className={cn('bg-white min-h-[64px] sm:min-h-[84px] p-1.5 sm:p-2 text-left flex flex-col gap-1 hover:bg-primary-wash/40 disabled:bg-sand/40 disabled:hover:bg-sand/40', isToday && 'ring-2 ring-inset ring-primary', inMonth && dnd?.drag?.day === idx && 'bg-primary-wash ring-2 ring-inset ring-primary')}
            >
              <span className={cn('text-sm font-semibold tnum flex items-center gap-1', inMonth ? (isToday ? 'text-primary-press' : 'text-ink') : 'text-ink-faint')}>
                {inMonth ? d : ''}
                {inMonth && off && <Ban className="w-3 h-3 text-ink-mute" aria-label={t('Non dispo')} />}
              </span>
              {appts.length > 0 && (
                <>
                  {/* Up to 3 appointment cards (who + rep initials), then « +N »; the day opens on click. */}
                  {appts
                    .slice()
                    .sort((x, y) => x.start - y.start)
                    .slice(0, 3)
                    .map((e) => {
                      const color = repById(e.repId)?.color ?? 'data-9'
                      const draggable = !!dnd?.canDrag(e)
                      return (
                        <span
                          key={e.id}
                          onPointerDown={draggable ? (ev) => dnd!.begin(ev, e, 'month') : undefined}
                          title={[formatHour(e.start), personOf(e), addressOf(e)].filter(Boolean).join(' · ')}
                          className={cn('flex items-center gap-1 min-w-0 rounded px-1 py-0.5 text-2xs font-semibold', `bg-${color} text-${color}-ink`, draggable && 'cursor-grab select-none [-webkit-touch-callout:none]', dnd?.drag?.id === e.id && 'opacity-40')}
                        >
                          <span className="truncate flex-1 min-w-0">{personOf(e) || t(e.title)}</span>
                          <RepAvatar id={e.repId} size="xs" className="w-4 h-4 text-[8px] bg-white/90 ring-1 ring-black/40 shrink-0 hidden sm:inline-flex" />
                        </span>
                      )
                    })}
                  {appts.length > 3 && <span className="text-2xs font-semibold text-ink-mute">{t('+{n} autres', { n: appts.length - 3 })}</span>}
                </>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** October 2026. Days with data use the real appointments; other days show the mockup's sample density. */
export function MonthView({ evts, onPickDay, offset = 0 }: { evts: CalEvent[]; onPickDay: (day: number) => void; offset?: number }) {
  if (API_MODE || offset) return <RealMonthView evts={evts} onPickDay={onPickDay} offset={offset} />
  const cells = Array.from({ length: 35 }, (_, i) => i - 4 + 1)
  const weekend = (d: number) => new Date(2026, 9, d).getDay() % 6 === 0
  const realDays = new Set(evts.filter((e) => e.kind === 'appt').map((e) => e.day))
  const countFor = (d: number) => {
    const idx = d - 18
    if ((d >= 18 && d <= 24) || realDays.has(idx)) return evts.filter((e) => e.day === idx && e.type !== 'Non dispo').length
    if (d < 1 || d > 31) return 0
    return d > 24 ? Math.max(0, ((d * 7) % 9) - (weekend(d) ? 9 : 0)) : ((d * 5) % 11) + (weekend(d) ? -8 : 2)
  }
  return (
    <div className="p-4 lg:h-full">
      <div className="grid grid-cols-7 lg:grid-rows-[auto] lg:auto-rows-fr lg:h-full gap-px bg-hairline rounded-lg overflow-hidden">
        {DAY_ABBR.map((d) => (
          <div key={d} className="bg-sand label-caps text-center py-2">
            {t(d)}
          </div>
        ))}
        {cells.map((d, i) => {
          const inMonth = d >= 1 && d <= 31
          const count = Math.max(0, countFor(d))
          const off = evts.some((e) => e.day === d - 18 && e.kind === 'absence')
          return (
            <button key={i} onClick={() => onPickDay(d - 18)} disabled={!inMonth} className={cn('bg-white min-h-[64px] sm:min-h-[84px] p-1.5 sm:p-2 text-left flex flex-col gap-1 hover:bg-primary-wash/40 disabled:bg-sand/40 disabled:hover:bg-sand/40', d === 20 && 'ring-2 ring-inset ring-primary')}>
              <span className={cn('text-sm font-semibold tnum flex items-center gap-1', inMonth ? (d === 20 ? 'text-primary-press' : 'text-ink') : 'text-ink-faint')}>
                {inMonth ? d : ''}
                {inMonth && off && <Ban className="w-3 h-3 text-ink-mute" aria-label={t('Non dispo')} />}
              </span>
              {inMonth && count > 0 && (
                <>
                  <div className="flex flex-wrap gap-0.5">
                    {Array.from({ length: Math.min(count, 12) }, (_, k) => (
                      <span key={k} className={cn('w-1.5 h-1.5 rounded-full', `bg-${agendaReps()[k % Math.max(1, agendaReps().length)]?.color ?? 'data-1'}-ink`)} />
                    ))}
                  </div>
                  <span className="text-2xs text-ink-mute mt-auto tnum">{count}</span>
                </>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
