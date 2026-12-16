/**
 * The two agenda calendars' extra views:
 * - Estimates: a list of appointments (the hour-grid views live in ./calendar).
 * - Jobs (work days of signed quotes): week, month and list views, separate from the estimates' grid.
 */
import { useNavigate } from 'react-router-dom'
import { CalendarCheck2, ChevronLeft, ChevronRight, HardHat, MapPin } from 'lucide-react'
import { Empty, RepAvatar } from '../../components/ui'
import { companyById, repById } from '../../data/mock'
import { dayDate, dayFromIso, workTone, type JobRecord } from '../../data/calendar'
import { cn, formatHour, money } from '../../lib/utils'
import { locale, t } from '../../i18n'
import { DAY_ABBR, TODAY_INDEX, addressOf, capitalize, jobAddress, personOf, useScopedJobs, type CalEvent } from './calendar'

const dayTitle = (d: number) => capitalize(dayDate(d).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))

/* ── Estimates: list view ─────────────────────────────────────────────── */

/** Appointments of the period, by day (absences and busy blocks are left out). */
export function AppointmentsList({ evts, from, to, onOpen }: { evts: CalEvent[]; from: number; to: number; onOpen: (a: CalEvent) => void }) {
  const appts = evts.filter((e) => e.kind === 'appt' && e.day >= from && e.day <= to).sort((a, b) => a.day - b.day || a.start - b.start)
  if (!appts.length) return <Empty icon={CalendarCheck2} title={t('Aucun rendez-vous pour cette période')} />
  const days = [...new Set(appts.map((a) => a.day))]
  return (
    <div className="divide-y divide-hairline">
      {days.map((d) => (
        <section key={d}>
          <h3 className={cn('px-4 py-2 text-xs font-semibold bg-sand/60', d === TODAY_INDEX ? 'text-primary-press' : 'text-ink-secondary')}>
            {dayTitle(d)}
            {d === TODAY_INDEX && ` · ${t("Aujourd'hui")}`}
          </h3>
          <ul className="divide-y divide-hairline">
            {appts
              .filter((a) => a.day === d)
              .map((a) => {
                const rep = repById(a.repId)
                return (
                  <li key={a.id}>
                    <button onClick={() => onOpen(a)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-sand/60">
                      <span className="w-20 shrink-0 text-sm font-semibold text-ink tnum">
                        {formatHour(a.start)}
                        <span className="block text-2xs font-normal text-ink-mute">{formatHour(a.end)}</span>
                      </span>
                      <span className={cn('w-1 self-stretch rounded-full shrink-0', `bg-${rep?.color ?? 'data-9'}-ink`)} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-ink truncate">{personOf(a) || t(a.title)}</span>
                        <span className="block text-xs text-ink-mute truncate">
                          {t(a.type)}
                          {a.title && personOf(a) && a.title !== a.type ? ` · ${t(a.title)}` : ''}
                          {a.quoteNo ? ` · ${a.quoteNo}` : ''}
                        </span>
                        {/* Phone: the address goes under the name (beside it from sm up). */}
                        {addressOf(a) && <span className="block sm:hidden text-xs text-ink-mute truncate">{addressOf(a)}</span>}
                      </span>
                      {addressOf(a) && (
                        <span className="hidden sm:inline-flex items-center gap-1 text-xs text-ink-mute min-w-0 max-w-[45%]" title={addressOf(a)}>
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{addressOf(a)}</span>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1.5 shrink-0 text-xs text-ink-secondary">
                        <RepAvatar id={a.repId} size="xs" />
                        <span className="hidden md:inline">{rep?.first ?? '—'}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/* ── Jobs calendar ────────────────────────────────────────────────────── */

type JobFilter = (j: JobRecord) => boolean

function JobBar({ j, onOpen, cutLeft, cutRight, tall }: { j: JobRecord; onOpen: (j: JobRecord) => void; cutLeft?: boolean; cutRight?: boolean; tall?: boolean }) {
  const navigate = useNavigate()
  const company = companyById(j.company)
  const address = jobAddress(j)
  // The client's name opens their page (the lead's when there is no client yet); the rest of the card opens the job.
  const personLink = j.clientId ? `/clients/${j.clientId}` : j.leadId ? `/leads/${j.leadId}` : undefined
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(j)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onOpen(j)
      }}
      className={cn('w-full h-full rounded-md px-2 text-left border flex flex-col justify-center min-w-0 cursor-pointer hover:shadow-elevated', workTone(company.id, company.tone))}
      title={[t(company.short), j.client, address, j.quoteNo, t(j.work)].filter(Boolean).join(' · ')}
    >
      <span className="flex items-center gap-1 text-xs font-semibold min-w-0">
        {cutLeft && <ChevronLeft className="w-3 h-3 shrink-0 -ml-1" />}
        <span className="truncate flex-1 min-w-0">
          {personLink ? (
            <button
              type="button"
              className="max-w-full truncate align-bottom hover:underline"
              onClick={(e) => {
                e.stopPropagation()
                navigate(personLink)
              }}
              title={j.clientId ? t('Ouvrir la fiche du client') : t('Ouvrir le lead')}
            >
              {j.client}
            </button>
          ) : (
            j.client
          )}
        </span>
        {cutRight && <ChevronRight className="w-3 h-3 shrink-0 -mr-1" />}
      </span>
      {tall && <span className="text-2xs opacity-80 truncate">{address || t(j.work)}</span>}
    </div>
  )
}

/** Work days (a week, or one day): one bar per job across its days, packed into as few rows as possible. */
export function JobsWeekView({ days, onOpenJob, filter }: { days: number[]; onOpenJob: (j: JobRecord) => void; filter: JobFilter }) {
  const first = days[0]
  const last = days[days.length - 1]
  const jobs = useScopedJobs(first, last).filter(filter).sort((a, b) => a.startDay! - b.startDay! || b.days - a.days)
  const rows: JobRecord[][] = []
  for (const j of jobs) {
    const row = rows.find((r) => r[r.length - 1].startDay! + r[r.length - 1].days <= j.startDay!)
    if (row) row.push(j)
    else rows.push([j])
  }
  // The empty message sits outside the sideways-scrolling grid, so on a phone it is centred on the screen, not on the 760px week.
  return (
    <div>
    <div className="overflow-x-auto">
      <div className={cn(days.length > 1 && 'min-w-[760px] sm:min-w-0')}>
        <div className="grid border-b border-hairline" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))` }}>
          {days.map((d) => {
            const date = dayDate(d)
            return (
              <div key={d} className={cn('py-2.5 text-center border-l border-hairline first:border-l-0', d === TODAY_INDEX && 'bg-primary-wash/50')}>
                <p className="label-caps">{t(DAY_ABBR[date.getDay()])}</p>
                <p className={cn('text-lg font-semibold tnum mx-auto w-8 h-8 rounded-full flex items-center justify-center', d === TODAY_INDEX ? 'bg-primary text-white' : 'text-ink')}>{date.getDate()}</p>
              </div>
            )
          })}
        </div>
        {rows.length === 0 ? null : (
          <div className="relative py-2 min-h-[18rem]">
            {/* Day columns behind the bars. */}
            <div className="absolute inset-0 grid pointer-events-none" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))` }}>
              {days.map((d) => (
                <div key={d} className={cn('border-l border-hairline first:border-l-0', d === TODAY_INDEX && 'bg-primary-wash/30')} />
              ))}
            </div>
            <div className="relative grid gap-y-1.5" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))`, gridAutoRows: '44px' }}>
              {rows.flatMap((row, r) =>
                row.map((j) => {
                  const from = Math.max(first, j.startDay!)
                  const to = Math.min(last, j.startDay! + j.days - 1)
                  return (
                    <div key={j.id} className="px-1" style={{ gridColumn: `${from - first + 1} / span ${to - from + 1}`, gridRow: r + 1 }}>
                      <JobBar j={j} onOpen={onOpenJob} tall cutLeft={j.startDay! < first} cutRight={j.startDay! + j.days - 1 > last} />
                    </div>
                  )
                }),
              )}
            </div>
          </div>
        )}
      </div>
    </div>
    {rows.length === 0 && <Empty icon={HardHat} title={t('Aucun travail planifié pour cette période.')} />}
    </div>
  )
}

/** The current month: up to three jobs per day, « +n » for the rest. Clicking a day opens that day. */
export function JobsMonthView({ onPickDay, onOpenJob, filter, offset = 0 }: { onPickDay: (day: number) => void; onOpenJob: (j: JobRecord) => void; filter: JobFilter; offset?: number }) {
  const today = dayDate(TODAY_INDEX)
  const shown = new Date(today.getFullYear(), today.getMonth() + offset, 1, 12)
  const y = shown.getFullYear()
  const m = shown.getMonth()
  const daysInMonth = new Date(y, m + 1, 0).getDate()
  const lead = new Date(y, m, 1, 12).getDay()
  const cellCount = Math.ceil((lead + daysInMonth) / 7) * 7
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const indexOf = (d: number) => dayFromIso(`${y}-${pad2(m + 1)}-${pad2(d)}`)
  const jobs = useScopedJobs(indexOf(1), indexOf(daysInMonth)).filter(filter)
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
          const onDay = inMonth ? jobs.filter((j) => j.startDay! <= idx && j.startDay! + j.days - 1 >= idx) : []
          return (
            <div key={i} className={cn('bg-white min-h-[84px] p-1.5 flex flex-col gap-1', !inMonth && 'bg-sand/40', inMonth && idx === TODAY_INDEX && 'ring-2 ring-inset ring-primary')}>
              {inMonth && (
                <button onClick={() => onPickDay(idx)} className={cn('self-start text-sm font-semibold tnum hover:underline', idx === TODAY_INDEX ? 'text-primary-press' : 'text-ink')}>
                  {d}
                </button>
              )}
              {onDay.slice(0, 3).map((j) => (
                <div key={j.id} className="h-6">
                  <JobBar j={j} onOpen={onOpenJob} />
                </div>
              ))}
              {onDay.length > 3 && (
                <button onClick={() => onPickDay(idx)} className="text-2xs font-semibold text-ink-mute hover:text-ink text-left">
                  {t('+{n} autres', { n: onDay.length - 3 })}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Jobs of the period as a list, by start day. */
export function JobsListView({ from, to, onOpenJob, filter }: { from: number; to: number; onOpenJob: (j: JobRecord) => void; filter: JobFilter }) {
  const jobs = useScopedJobs(from, to)
    .filter(filter)
    .sort((a, b) => a.startDay! - b.startDay! || a.client.localeCompare(b.client))
  if (!jobs.length) return <Empty icon={HardHat} title={t('Aucun travail planifié pour cette période.')} />
  return (
    <ul className="divide-y divide-hairline">
      {jobs.map((j) => {
        const company = companyById(j.company)
        return (
          <li key={j.id}>
            <button onClick={() => onOpenJob(j)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-sand/60">
              <span className="w-40 shrink-0 text-xs font-semibold text-ink-secondary">
                {dayTitle(j.startDay!)}
                <span className="block font-normal text-ink-mute">{t(j.days > 1 ? '{n} jours' : '{n} jour', { n: j.days })}</span>
              </span>
              <span className={cn('w-1 self-stretch rounded-full shrink-0', company.dot)} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-ink truncate">{j.client}</span>
                <span className="block text-xs text-ink-mute truncate">
                  <span className="tnum">{j.quoteNo}</span> · {t(j.work)}
                </span>
                {jobAddress(j) && <span className="block sm:hidden text-xs text-ink-mute truncate">{jobAddress(j)}</span>}
              </span>
              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-ink-mute min-w-0 max-w-[40%]" title={jobAddress(j)}>
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{jobAddress(j)}</span>
              </span>
              <span className="hidden md:inline text-xs font-semibold text-ink-secondary shrink-0">{t(j.stage)}</span>
              <span className="text-sm font-semibold text-ink tnum shrink-0 w-24 text-right">{money(j.amount, false)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
