import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Ban, CalendarCheck2, CalendarDays, CalendarOff, CalendarPlus, CalendarRange, ChevronLeft, ChevronRight, HardHat, List, Search } from 'lucide-react'
import { Card, Empty, Page, PageHeader, Tabs } from '../components/ui'
import { Loading } from '../components/states'
import { inScope, useApp } from '../context/AppContext'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { quoteById, quoteByNo, request, useStore } from '../data/store'
import { ABSENCES, dayDate, dayFromIso, jobById, type Absence, type AppointmentRecord, type JobRecord } from '../data/calendar'
import { normalize } from '../lib/utils'
import { API_MODE } from '../api/config'
import { repsOf } from '../data/api-sync'
import { errorMessage } from '../api/http'
import { ScheduleConflictError, calendarSyncInfo, conflictLabel, ensureAgenda, moveVisit } from '../data/agenda-api'
import { confirmAction } from '../components/states'
import { updateAppointment } from '../data/store'
import { formatHour } from '../lib/utils'
import { CalendarDragProvider, type MoveTo } from './agenda/drag'
import { toast } from '../lib/toast'
import { FilterChips, FilterPopover, type FilterField, type FilterValues } from '../components/filter-popover'
import { AppointmentsList, JobsListView, JobsMonthView, JobsWeekView } from './agenda/split'
import { APPOINTMENT_TYPES } from './agenda/drawers'
import { JOB_STAGES } from '../data/calendar'
import { APPOINTMENTS, COMPANIES, type CompanyId } from '../data/mock'
import { crewKey, useCrews } from '../data/crews'
import { locale, t } from '../i18n'
import { agendaReps, DayView, MonthView, TODAY_INDEX, WeekView, calendarEvents, capitalize, personOf, type CalEvent } from './agenda/calendar'
import { AppointmentDrawer, AppointmentForm, prefillFromQuote, type AppointmentPrefill } from './agenda/drawers'
import { AbsenceDrawer, JobDrawer, ScheduleDrawer, UnscheduledPanel, WorkOrderDrawer, type ScheduleTarget } from './agenda/jobs'

type View = 'jour' | 'semaine' | 'mois' | 'liste'
/** Two calendars: estimates (appointments) and jobs (work days of signed quotes). */
type CalendarKind = 'estimations' | 'travaux'

let loadedOnce = false

/**
 * Agenda page (mockup: `H4`). `?nouveau=<quote id|no>` opens the booking form prefilled.
 * Reps without `calendar.allReps` see and book only their own calendar.
 */
export default function Agenda() {
  useStore()
  const { scope } = useApp()
  const { user, can } = useAuth()
  const access = useAccess()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<View>('semaine')
  const [weekStart, setWeekStart] = useState(0)
  const [day, setDay] = useState(TODAY_INDEX)
  /** Month view: months from the current one. */
  const [monthOffset, setMonthOffset] = useState(0)
  const [loading, setLoading] = useState(!loadedOnce)
  const [selected, setSelected] = useState<CalEvent | null>(null)
  const [form, setForm] = useState<{ prefill: AppointmentPrefill | null; editing: AppointmentRecord | null } | null>(null)
  const [formKey, setFormKey] = useState(0)
  const calendar: CalendarKind = params.get('calendrier') === 'travaux' ? 'travaux' : 'estimations'
  const setCalendar = (c: CalendarKind) => {
    params.set('calendrier', c)
    setParams(params, { replace: true })
  }
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<FilterValues>({ rep: '', type: '', company: '', stage: '', crew: '' })
  const [job, setJob] = useState<JobRecord | null>(null)
  const [schedule, setSchedule] = useState<ScheduleTarget | null>(null)
  const [workOrder, setWorkOrder] = useState<JobRecord | null>(null)
  const [absence, setAbsence] = useState<Absence | 'new' | null>(null)

  const allReps = can('calendar.allReps')
  const reps = allReps ? agendaReps().filter((r) => r.company === 'all' || inScope(scope, r.company)) : agendaReps().filter((r) => r.id === user?.repId)
  const visibleRepIds = reps.filter((r) => !filters.rep || r.id === filters.rep).map((r) => r.id)
  // QA #76: the appointment form offers the company's active reps only (people seen on records are not reps the
  // server accepts). « Toutes les compagnies »: the reps of the companies shown.
  const formReps = API_MODE
    ? (() => {
        const ids = new Set((scope === 'all' ? COMPANIES.map((c) => c.id) : [scope]).flatMap((c) => repsOf(c as CompanyId).map((r) => r.id)))
        return reps.filter((r) => ids.has(r.id))
      })()
    : reps
  const q = normalize(query.trim())
  // Estimates: appointments of the shown reps, by type and search; absences / busy blocks only when not narrowing.
  const evts = calendarEvents(visibleRepIds).filter((e) => {
    if (e.kind !== 'appt') return !q && !filters.type
    // QA #51: a company's calendar shows its own appointments (a rep of both companies has both); time off stays.
    const co = (e as { companyId?: CompanyId }).companyId
    const shownCo = filters.company || (scope !== 'all' ? scope : '')
    if (API_MODE && co && shownCo && co !== shownCo && e.type !== 'Non dispo') return false
    if (filters.type && e.type !== filters.type) return false
    return !q || normalize([personOf(e), e.title, e.city, e.type, e.quoteNo].filter(Boolean).join(' ')).includes(q)
  })
  // Work agenda by crew: the crews named on the companies' work days (GET /companies/:id/crews).
  const crewCompanies = (filters.company ? [filters.company] : scope === 'all' ? COMPANIES.map((c) => c.id) : [scope]) as CompanyId[]
  const crews = useCrews(crewCompanies, calendar === 'travaux')
  // Jobs: company, stage, crew (compared like the server: case and outer spaces ignored) and search.
  const jobFilter = (j: JobRecord) =>
    (!filters.company || j.company === filters.company) &&
    (!filters.stage || j.stage === filters.stage) &&
    (!filters.crew || crewKey(j.crew) === crewKey(filters.crew)) &&
    (!q || normalize(`${j.client} ${j.quoteNo} ${j.city} ${j.work} ${j.crew ?? ''}`).includes(q))
  const filterFields: FilterField[] =
    calendar === 'estimations'
      ? [
          ...(reps.length > 1 ? [{ key: 'rep', label: 'Représentant', all: 'Tous les représentants', options: reps.map((r) => ({ value: r.id, label: r.name })) }] : []),
          { key: 'type', label: 'Type de rendez-vous', all: 'Tous les types', options: APPOINTMENT_TYPES.map((x) => ({ value: x, label: t(x) })) },
        ]
      : [
          ...(scope === 'all' ? [{ key: 'company', label: 'Compagnie', all: 'Toutes les compagnies', options: COMPANIES.map((c) => ({ value: c.id as string, label: c.name })) }] : []),
          { key: 'stage', label: 'Étape', all: 'Toutes les étapes', options: JOB_STAGES.map((x) => ({ value: x, label: t(x) })) },
          ...(crews.length ? [{ key: 'crew', label: 'Équipe', all: 'Toutes les équipes', options: crews.map((c) => ({ value: c, label: c })) }] : []),
        ]

  useEffect(() => {
    if (loadedOnce || API_MODE) return
    request(true, { ms: 350 }).then(() => {
      loadedOnce = true
      setLoading(false)
    })
  }, [])

  const goTo = (d: number) => {
    setDay(d)
    setWeekStart(Math.floor(d / 7) * 7)
  }

  // `?modifier=<appointment id>` (from Today's drawer): opens that appointment's edit form.
  const editId = params.get('modifier')
  useEffect(() => {
    if (!editId) return
    const a = (APPOINTMENTS as AppointmentRecord[]).find((x) => x.id === editId)
    if (a) {
      goTo(a.day)
      setForm({ prefill: null, editing: a })
      setFormKey((k) => k + 1)
    }
    params.delete('modifier')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId])

  // `?jour=<day index>` (after booking from « Nouveau › Rendez-vous » on another page): show that day's week.
  const showDay = params.get('jour')
  useEffect(() => {
    if (showDay === null) return
    const d = Number(showDay)
    if (Number.isFinite(d)) {
      if (view === 'mois') setView('semaine')
      goTo(d)
    }
    params.delete('jour')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDay])

  const fromQuote = params.get('nouveau')
  useEffect(() => {
    if (!fromQuote) return
    const q = fromQuote === 'vide' ? undefined : (quoteById(fromQuote) ?? quoteByNo(fromQuote))
    // `?nouveau=vide` (top bar « Nouveau › Rendez-vous »): an empty booking form.
    if (fromQuote === 'vide') {
      setForm({ prefill: null, editing: null })
      setFormKey((k) => k + 1)
    } else if (q && access.quote(q)) {
      // Only from a quote the user may open (a rep: their own).
      const repId = allReps || q.repId === user?.repId ? q.repId : (user?.repId ?? q.repId)
      setForm({ prefill: prefillFromQuote(q, repId), editing: null })
      setFormKey((k) => k + 1)
    }
    params.delete('nouveau')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromQuote])

  const openNew = () => {
    setForm({ prefill: null, editing: null })
    setFormKey((k) => k + 1)
  }
  const openEvent = (e: CalEvent) => {
    if (e.kind === 'absence') return setAbsence(ABSENCES.find((a) => a.id === e.absenceId) ?? null)
    if (e.kind === 'busy') return
    setSelected(e)
  }
  const weekly = view === 'semaine' || view === 'liste'
  const step = (dir: -1 | 1) => {
    if (view === 'mois') setMonthOffset((m) => m + dir)
    else if (weekly) setWeekStart((w) => w + 7 * dir)
    else goTo(day + dir)
  }
  const goToday = () => {
    if (view === 'mois') setMonthOffset(0)
    else if (weekly) setWeekStart(0)
    else goTo(TODAY_INDEX)
  }
  const isToday = view === 'mois' ? monthOffset === 0 : weekly ? weekStart === 0 : day === TODAY_INDEX

  const fmt = (d: number, o: Intl.DateTimeFormatOptions) => dayDate(d).toLocaleDateString(locale(), o)
  const today = dayDate(TODAY_INDEX)
  const month = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1, 12)
  const label =
    view === 'mois'
      ? capitalize(month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' }))
      : weekly
        ? `${fmt(weekStart, { day: 'numeric', month: 'short' })} – ${fmt(weekStart + 6, { day: 'numeric', month: 'short', year: 'numeric' })}`
        : capitalize(fmt(day, { weekday: 'long', day: 'numeric', month: 'long' }))

  const viewProps = { evts, onOpen: openEvent, showJobs: false, onOpenJob: setJob }

  // Drag and drop: a visit the user may move (not absences, busy blocks or work days).
  const canDrag = (a: CalEvent) => (a.kind ?? 'appt') === 'appt' && a.type !== 'Non dispo' && access.moveAppointment(a)
  const moveEvent = async (a: CalEvent, to: MoveTo) => {
    const before = { day: a.day, start: a.start, end: a.end, repId: a.repId }
    const after = { day: to.day, start: to.start, end: to.start + (a.end - a.start), repId: to.repId }
    const when = `${capitalize(dayDate(to.day).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))} · ${formatHour(to.start)}`
    // Moves at once; put back if the server refuses.
    updateAppointment(a.id, after)
    if (!API_MODE) return toast(t('Déplacé · {when}', { when }))
    const send = (force: boolean) => moveVisit({ id: a.id, ...after, repId: to.repId !== a.repId ? to.repId : undefined, force })
    try {
      await send(false).catch(async (e) => {
        if (!(e instanceof ScheduleConflictError)) throw e
        const busy = e.conflicts.map(conflictLabel).map((c) => `${c.when} · ${c.what ?? t('Occupé')}`).join('\n')
        if (!(await confirmAction({ title: t('Le représentant est déjà occupé'), body: busy, confirmLabel: t('Déplacer quand même') }))) throw null
        return send(true)
      })
      toast(t('Déplacé · {when}', { when }))
    } catch (e) {
      updateAppointment(a.id, before)
      if (e) toast(errorMessage(e))
    }
  }
  const rangeFrom = view === 'jour' ? day : weekStart
  const rangeTo = view === 'jour' ? day : weekStart + 6

  // API mode: load the shown weeks from GET /appointments (the month view: the whole shown month).
  const loadFrom = view === 'mois' ? dayFromIso(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`) : rangeFrom
  const loadTo = view === 'mois' ? loadFrom + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() - 1 : rangeTo
  useEffect(() => {
    if (!API_MODE) return
    let live = true
    ensureAgenda(loadFrom, loadTo)
      .catch((e) => live && toast(errorMessage(e)))
      .finally(() => {
        loadedOnce = true
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [loadFrom, loadTo])
  // With the server, the hint only shows once calendar sync is set up (Google keys on the server).
  const [syncOffered, setSyncOffered] = useState(!API_MODE)
  useEffect(() => {
    if (!API_MODE) return
    let live = true
    void calendarSyncInfo().then((i) => live && setSyncOffered(!!i && (i.providers.length > 0 || i.connections.length > 0)))
    return () => {
      live = false
    }
  }, [])
  const connectedHint = syncOffered && user && reps.some((r) => r.id === user.repId)

  // On a computer (lg and up) the calendar card fills the rest of the screen; phones and tablets keep the page flow.
  const cardRef = useRef<HTMLElement>(null)
  const [fillHeight, setFillHeight] = useState<number>()
  useLayoutEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    const measure = () => {
      const el = cardRef.current
      if (!el || !wide.matches) return setFillHeight(undefined)
      const top = el.getBoundingClientRect().top + window.scrollY
      setFillHeight(Math.max(420, window.innerHeight - top - 20))
    }
    measure()
    window.addEventListener('resize', measure)
    wide.addEventListener('change', measure)
    return () => {
      window.removeEventListener('resize', measure)
      wide.removeEventListener('change', measure)
    }
  }, [loading])

  return (
    // Computers: tighter gaps so the calendar card gets the height (tabs sit beside the title, one toolbar row).
    <Page className="lg:max-w-none lg:py-5 lg:space-y-3">
      <PageHeader
        title={allReps ? t('Agenda') : t('Votre agenda')}
        actions={
          <>
            <div className="hidden lg:block mr-auto lg:mr-2">
              <Tabs<CalendarKind>
                value={calendar}
                onChange={setCalendar}
                tabs={[
                  { value: 'estimations', label: t('Estimations'), icon: CalendarCheck2 },
                  { value: 'travaux', label: t('Travaux'), icon: HardHat },
                ]}
              />
            </div>
            {calendar === 'estimations' && <>
            <button className="btn btn-sm btn-secondary" onClick={() => setAbsence('new')}>
              <Ban className="w-4 h-4" />
              <span>{t('Absence')}</span>
            </button>
            <button className="btn btn-sm btn-primary" onClick={openNew} disabled={reps.length === 0}>
              <CalendarPlus className="w-4 h-4" />
              {t('Rendez-vous')}
            </button>
          </>}
          </>
        }
      />
      <div className="lg:hidden">
        <Tabs<CalendarKind>
          value={calendar}
          onChange={setCalendar}
          tabs={[
            { value: 'estimations', label: t('Estimations'), icon: CalendarCheck2 },
            { value: 'travaux', label: t('Travaux'), icon: HardHat },
          ]}
        />
      </div>
      <Card pad={false} ref={cardRef} style={fillHeight ? { height: fillHeight } : undefined}>
        <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-3 lg:py-2.5 border-b border-hairline space-y-3 lg:space-y-2 shrink-0">
          {/* One row on a computer: navigator · search · filters · views (wraps on smaller screens). */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
            <div className="flex items-center gap-2 order-1">
              <div className="inline-flex items-center rounded-lg border border-hairline-strong bg-white shadow-sm overflow-hidden">
                <button
                  className="w-9 h-9 flex items-center justify-center text-ink hover:bg-sand active:bg-stone"
                  aria-label={view === 'mois' ? t('Mois précédent') : weekly ? t('Semaine précédente') : t('Jour précédent')}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft className="w-5 h-5" strokeWidth={2.5} />
                </button>
                <button className="h-9 px-3 text-sm font-semibold text-ink border-x border-hairline-strong hover:bg-sand disabled:text-ink-mute disabled:hover:bg-white" disabled={isToday} onClick={goToday}>
                  {view === 'mois' ? t('Ce mois-ci') : t("Aujourd'hui")}
                </button>
                <button
                  className="w-9 h-9 flex items-center justify-center text-ink hover:bg-sand active:bg-stone"
                  aria-label={view === 'mois' ? t('Mois suivant') : weekly ? t('Semaine suivante') : t('Jour suivant')}
                  onClick={() => step(1)}
                >
                  <ChevronRight className="w-5 h-5" strokeWidth={2.5} />
                </button>
              </div>
              <p className="text-base font-semibold text-ink ml-2 whitespace-nowrap">{label}</p>
            </div>
            <div className="order-2 lg:ml-auto lg:order-4">
            <Tabs<View>
              value={view}
              onChange={(v) => {
                if (v === 'jour') setDay(weekStart === 0 ? TODAY_INDEX : weekStart + 1)
                setView(v)
              }}
              tabs={[
                { value: 'jour', label: t('Jour') },
                { value: 'semaine', label: t('Semaine'), icon: CalendarRange },
                { value: 'mois', label: t('Mois'), icon: CalendarDays },
                { value: 'liste', label: t('Liste'), icon: List, divider: true },
              ]}
            />
            </div>
            <div className="relative order-3 flex-1 min-w-[12rem] max-w-md lg:max-w-xs">
              <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('Rechercher…')}
                aria-label={calendar === 'estimations' ? t('Rechercher un rendez-vous') : t('Rechercher des travaux')}
                className="form-input pl-9"
              />
            </div>
            <div className="order-3">
              <FilterPopover fields={filterFields} value={filters} onChange={setFilters} />
            </div>
          </div>
          <FilterChips fields={filterFields} value={filters} onChange={setFilters} />
          {calendar === 'estimations' && connectedHint && (
            <p className="text-2xs text-ink-mute flex items-center gap-1.5">
              <CalendarOff className="w-3 h-3" />
              {API_MODE ? t('Les plages occupées de Google Agenda bloquent la réservation (Profil → Agenda connecté).') : t('Les plages occupées de Google Agenda bloquent la réservation (Paramètres → Agendas connectés).')}
            </p>
          )}
        </div>
        <div className="flex-1 min-h-0 overflow-auto">
        {loading ? (
          <Loading label={t('Chargement de l’agenda…')} />
        ) : calendar === 'travaux' ? (
          <>
            {view === 'jour' && <JobsWeekView days={[day]} onOpenJob={setJob} filter={jobFilter} />}
            {view === 'semaine' && <JobsWeekView days={Array.from({ length: 7 }, (_, i) => weekStart + i)} onOpenJob={setJob} filter={jobFilter} />}
            {view === 'mois' && (
              <JobsMonthView
                offset={monthOffset}
                filter={jobFilter}
                onOpenJob={setJob}
                onPickDay={(d) => {
                  goTo(d)
                  setView('jour')
                }}
              />
            )}
            {view === 'liste' && <JobsListView from={weekStart} to={weekStart + 6} onOpenJob={setJob} filter={jobFilter} />}
          </>
        ) : reps.length === 0 ? (
          <Empty icon={CalendarOff} title={t('Aucun agenda à afficher')}>
            {t('Votre compte n’a pas d’agenda de représentant. Demandez à un administrateur l’accès aux agendas de l’équipe.')}
          </Empty>
        ) : (
          <CalendarDragProvider canDrag={canDrag} canReassign={can('calendar.moveOthers')} onMove={(a, to) => void moveEvent(a, to)}>
            {view === 'semaine' && (
              <WeekView
                weekStart={weekStart}
                {...viewProps}
                onOpenDay={(d) => {
                  goTo(d)
                  setView('jour')
                }}
              />
            )}
            {view === 'jour' && <DayView day={day} reps={visibleRepIds} {...viewProps} />}
            {view === 'mois' && (
              <MonthView
                offset={monthOffset}
                evts={evts}
                onPickDay={(d) => {
                  // A day of the month opens that day.
                  goTo(d)
                  setView('jour')
                }}
              />
            )}
            {view === 'liste' && <AppointmentsList evts={evts} from={weekStart} to={weekStart + 6} onOpen={openEvent} />}
          </CalendarDragProvider>
        )}
        </div>
        </div>
      </Card>
      {calendar === 'travaux' ? (
        can('jobs.schedule') && (
          <div className="mt-4">
            <UnscheduledPanel onPlan={setSchedule} />
          </div>
        )
      ) : null}

      <AppointmentDrawer
        a={selected}
        onClose={() => setSelected(null)}
        onEdit={(a) => {
          setSelected(null)
          setForm({ prefill: null, editing: a })
          setFormKey((k) => k + 1)
        }}
      />
      {form && (
        <AppointmentForm
          key={formKey}
          open
          prefill={form.prefill}
          editing={form.editing}
          reps={(() => {
            const list = formReps.length || !API_MODE ? formReps : reps
            // Editing an appointment of a rep no longer offered (inactive): keep them so the field isn't blank.
            const own = form.editing && !list.some((r) => r.id === form.editing!.repId) ? agendaReps().find((r) => r.id === form.editing!.repId) : undefined
            return own ? [own, ...list] : list
          })()}
          onClose={() => setForm(null)}
          onSaved={(a) => {
            if (view === 'mois') setView('semaine')
            goTo(a.day)
          }}
        />
      )}
      <JobDrawer
        job={job ? (jobById(job.id) ?? null) : null}
        onClose={() => setJob(null)}
        onSchedule={(j) => {
          setJob(null)
          setSchedule({ job: j })
        }}
        onWorkOrder={(j) => setWorkOrder(j)}
      />
      <ScheduleDrawer
        target={schedule}
        onClose={() => setSchedule(null)}
        onSaved={(j) => {
          setCalendar('travaux')
          if (j.startDay !== undefined) {
            setWeekStart(Math.floor(j.startDay / 7) * 7)
            if (view === 'mois') setView('semaine')
          }
        }}
      />
      <WorkOrderDrawer job={workOrder ? (jobById(workOrder.id) ?? null) : null} onClose={() => setWorkOrder(null)} />
      <AbsenceDrawer editing={absence} onClose={() => setAbsence(null)} />
    </Page>
  )
}
