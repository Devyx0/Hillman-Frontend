import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Bot, CalendarCheck2, CalendarDays, Eye, Phone, PhoneCall } from 'lucide-react'
import { AccentText, Card, Empty, Page, RepAvatar, Stat } from '../components/ui'
import { inScope, useApp } from '../context/AppContext'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { firstName } from '../auth/session'
import { useStore } from '../data/store'
import { openCreate } from '../lib/create'
import { AGENDA_TZ, TODAY_DAY, agendaClock } from '../data/calendar'
import { leadBucket, leadById } from '../data/leads'
import { APPOINTMENTS, LEADS, ME, QUOTES, REPS, clientById, fullName, repById } from '../data/mock'
import { API_MODE } from '../api/config'
import { scopeReps as scopeRepsOf } from '../data/reps'
import { GroupSummaryCard } from '../components/GroupSummary'
import { getLang, t, tx } from '../i18n'
import * as api from '../api/endpoints'
import type { ApiAppointment } from '../api/types'
import { AppointmentDrawer } from './agenda/drawers'
import type { CalEvent } from './agenda/calendar'
import { companyUuid } from '../data/api-sync'
import { isOldMigrated, statusTotals, usePipelineSummary } from '../data/pipeline-summary'
import { useRemoteList } from '../data/remote-list'
import { cn, formatHour, money } from '../lib/utils'

/**
 * "Aujourd'hui" dashboard (mockup: `xx`), per role:
 * - admin: unchanged (own day on Toitures / group, the reps' day on another company);
 * - team (`quotes.viewAll`, e.g. the coordinator): every rep's day in scope, rep shown on each row;
 * - rep: only their own visits, follow-ups, opened quotes and leads.
 */
export default function Today() {
  useStore()
  const { scope } = useApp()
  const { user, can } = useAuth()
  const access = useAccess()
  /** The appointment opened in the drawer (same drawer as the Agenda). */
  const [openAppt, setOpenAppt] = useState<CalEvent | null>(null)
  const navigate = useNavigate()
  const mode: 'admin' | 'team' | 'own' = !user || user.role === 'admin' ? 'admin' : can('quotes.viewAll') ? 'team' : 'own'
  const myRepId = mode === 'admin' ? ME.id : user!.repId
  const greetName = user ? firstName(user.name) : ME.first
  // With the backend an admin is usually not a representative (no agenda of their own): they see the reps in scope.
  const mine = mode === 'own' || (!API_MODE && mode === 'admin' && (scope === 'all' || scope === ME.company))
  const scopeReps = (API_MODE ? scopeRepsOf(scope) : REPS.filter((r) => r.company !== 'all' && inScope(scope, r.company))).map((r) => r.id)
  /** Row belongs to this dashboard (company scope, and the rep's own work in 'own' mode). */
  const mineOrTeam = (company: string, repId?: string) => inScope(scope, company) && (mode !== 'own' || repId === myRepId)
  const canSeeQuote = (q: (typeof QUOTES)[number]) => mineOrTeam(q.company, q.repId) && access.quote(q)
  const showRep = mode === 'team' || (API_MODE && mode === 'admin')

  // Today's appointments: always the user's own (an admin booking an unassigned lead books in their own calendar),
  // plus, in team / company views, those of the reps in scope.
  // With the backend, an admin sees every appointment of today in the company scope (whoever holds it).
  const allToday = API_MODE && mode === 'admin'
  const appointments = APPOINTMENTS.filter(
    (a) =>
      a.day === TODAY_DAY &&
      a.type !== 'Non dispo' &&
      (allToday ? scope === 'all' || a.companyId === scope : a.repId === myRepId || (!mine && scopeReps.includes(a.repId) && access.appointment(a))),
  ).sort((a, b) => a.start - b.start)

  // With the server, each card reads its own short list (quotes to call back, quotes opened by the client, new leads);
  // the tiles count with GET /pipeline/summary. Demo: the data in memory.
  const scopeUuid = scope !== 'all' ? companyUuid(scope) : undefined
  const ownRep = mode === 'own' ? myRepId : undefined
  const followUpList = useRemoteList('quotes', API_MODE ? { company: scopeUuid, rep: ownRep, status: 'to_call_back,reminder_email_sent' } : null, { limit: 25 })
  const openedList = useRemoteList('quotes', API_MODE ? { company: scopeUuid, rep: ownRep, opened: true, status: 'in_quote,reminder_email_sent' } : null, { limit: 100 })
  const newLeadList = useRemoteList('leads', API_MODE ? { company: scopeUuid, stage: 'new' } : null, { limit: 25 })
  const quoteSource = followUpList.enabled ? followUpList.rows : QUOTES
  // Full lists (the tiles count them); the cards show the first few.
  const allFollowUps = (() => {
    const pending = quoteSource.filter((q) => (q.status === 'À rappeler' || q.status === 'Rappel courriel envoyé') && canSeeQuote(q))
    if (mode !== 'admin') return pending
    const first = API_MODE ? undefined : QUOTES[0]
    if (!first) return pending
    return [first, ...pending.filter((q) => q.id !== first.id)].filter((q) => inScope(scope, q.company) && access.quote(q))
  })()
  const followUps = allFollowUps.slice(0, 6)

  const allOpened = (openedList.enabled ? openedList.rows : QUOTES).filter((q) => q.views > 0 && q.lastViewed && (q.status === 'En soumission' || q.status === 'Rappel courriel envoyé') && canSeeQuote(q)).sort(
    (a, b) => (b.lastViewed ?? '').localeCompare(a.lastViewed ?? '') || b.views - a.views,
  )
  const opened = allOpened.slice(0, 5)

  // API mode: « Suivis à faire » counted by the server (GET /pipeline/summary), like the Quotes page; the old imported
  // quotes the summary leaves out are added back from the list. A rep's own dashboard counts their quotes only.
  const CALLBACK = ['À rappeler', 'Rappel courriel envoyé']
  const summary = usePipelineSummary(API_MODE ? { company: scope !== 'all' ? companyUuid(scope) : undefined, ...(mode === 'own' && myRepId ? { rep: myRepId } : {}) } : null)
  const followUpCount = summary
    ? statusTotals(summary, allFollowUps.filter((q) => isOldMigrated(q, summary.excluded_old_migrated.before))).count(CALLBACK)
    : allFollowUps.length

  // The leads of the Leads tab's « Nouveaux » list, most recent first.
  const newLeads = (newLeadList.enabled ? newLeadList.rows : LEADS).filter((l) => leadBucket(l) === 'new' && inScope(scope, l.company) && access.lead(l)).sort((a, b) => ((b.receivedAt ?? b.received) > (a.receivedAt ?? a.received) ? 1 : -1))
  const shownLeads = newLeads.slice(0, 5)
  const leadVisits = useLeadVisits(shownLeads.map((l) => l.id))

  return (
    <Page>
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <h1 className="text-2xl md:text-3xl font-semibold text-ink tracking-tight whitespace-nowrap">
          <AccentText text={t('Bonjour *{name}*', { name: greetName })} />
        </h1>
        <div className="flex gap-2">
          <Link to="/agenda" className="btn btn-sm btn-secondary">
            <CalendarDays className="w-4 h-4" />
            {t('Agenda')}
          </Link>
          {mode === 'admin' && !API_MODE ? (
            <Link to="/soumissions/q64320" className="btn btn-sm btn-primary">
              {t('Nouvelle soumission')}
            </Link>
          ) : (
            <button className="btn btn-sm btn-primary" onClick={() => openCreate('quote')}>
              {t('Nouvelle soumission')}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-4">
        <Stat iconSide label={tx('plural', 'Rendez-vous')} value={appointments.length} icon={CalendarDays} />
        <Stat iconSide label={t('Suivis planifiés')} value={followUpCount} icon={PhoneCall} />
        <Stat iconSide label={t('Ouvertes')} value={openedList.enabled && openedList.loading ? '…' : `${allOpened.length}${openedList.hasMore ? '+' : ''}`} icon={Eye} />
      </div>

      {/* Vue Groupe: admins, on the all-companies scope (GET /group/summary). */}
      {API_MODE && scope === 'all' && user?.role === 'admin' && <GroupSummaryCard />}

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 md:gap-6">
        {/* Appointments carry the most detail: the wider card. */}
        <Card
          className="xl:col-span-3"
          title={tx('plural', 'Rendez-vous')}
          icon={CalendarDays}
          pad={false}
          actions={
            <Link to="/agenda" className="text-2xs font-bold text-primary-press">
              {t('Agenda')} <ArrowRight className="inline w-3 h-3" />
            </Link>
          }
        >
          {appointments.length === 0 ? (
            <Empty icon={CalendarCheck2} title={t("Aucun rendez-vous aujourd'hui")} />
          ) : (
            // Four columns that fit the card: the phone and quote under the client, the city under the type.
            <table className="w-full table-fixed">
              <colgroup>
                <col className="w-20" />
                <col />
                <col className="w-[34%]" />
                {!mine && <col className="w-12 xl:w-32" />}
              </colgroup>
              <thead className="border-b border-hairline">
                <tr>
                  <th className="th">{t('Heure')}</th>
                  <th className="th">{t('Client')}</th>
                  <th className="th">{t('Rendez-vous')}</th>
                  {!mine && (
                    <th className="th">
                      <span className="hidden xl:inline">{t('Représentant')}</span>
                      <span className="sr-only xl:hidden">{t('Représentant')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {appointments.map((a) => {
                  const client = a.clientId ? clientById(a.clientId) : undefined
                  // A visit booked on a lead (no client yet) shows the lead.
                  const lead = !client && a.leadId ? leadById(a.leadId) : undefined
                  // Not loaded on this device yet: the name and phone the server sent with the appointment.
                  const name = client ? fullName(client) : (lead?.name ?? a.person ?? '—')
                  const phone = client?.phone ?? lead?.phone ?? a.personPhone
                  return (
                    <tr
                      key={a.id}
                      tabIndex={0}
                      onClick={(e) => {
                        // The phone link inside the row keeps its own action.
                        if ((e.target as HTMLElement).closest('a,button')) return
                        setOpenAppt({ ...a, kind: 'appt' })
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && setOpenAppt({ ...a, kind: 'appt' })}
                      className="cursor-pointer hover:bg-sand/60 focus-visible:bg-sand/60 outline-none"
                      aria-label={t('Ouvrir le rendez-vous de {name}', { name })}
                    >
                      <td className="td font-semibold text-ink tnum whitespace-nowrap align-top">{formatHour(a.start)}</td>
                      <td className="td align-top min-w-0">
                        <span className="block text-ink font-medium truncate" title={name}>
                          {name}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink-mute min-w-0">
                          {a.quoteNo && <span className="tnum shrink-0">{a.quoteNo}</span>}
                          {phone && <PhoneLink phone={phone} />}
                        </span>
                      </td>
                      <td className="td align-top min-w-0">
                        <span className="block truncate" title={t(a.title)}>
                          {t(a.title)}
                        </span>
                        {a.city && (
                          <span className="block text-xs text-ink-mute truncate" title={a.city}>
                            {a.city}
                          </span>
                        )}
                      </td>
                      {!mine && (
                        <td className="td align-top" title={repById(a.repId)?.name}>
                          <RepCell id={a.repId} nameFrom="xl" />
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </Card>

        {/* Follow-ups run on their own (Paramètres → Suivis automatiques): a read-only list, nothing to tick off. */}
        <Card
          className="xl:col-span-2"
          title={t('Suivis planifiés')}
          icon={PhoneCall}
          pad={false}
          actions={
            <Link to="/soumissions?vue=callback" className="text-2xs font-bold text-primary-press">
              {t('Voir tout')} <ArrowRight className="inline w-3 h-3" />
            </Link>
          }
        >
          {followUps.length === 0 ? (
            <Empty icon={PhoneCall} title={t('Aucun suivi en attente')} />
          ) : (
            <div className="h-full overflow-x-auto">
              <table className="w-full table-fixed">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th">{t('Client')}</th>
                    <th className="th w-40">{t('Téléphone')}</th>
                    {showRep && <th className="th w-14 2xl:w-32" title={t('Représentant')}><span className="2xl:hidden">{t('Rep.')}</span><span className="hidden 2xl:inline">{t('Représentant')}</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {followUps.map((q) => {
                    const client = clientById(q.clientId)
                    return (
                      <tr key={q.id}>
                        <td className="td">
                          <Link to={`/soumissions/${q.id}`} className="block min-w-0 hover:underline">
                            <span className="block text-ink font-medium truncate">{client ? fullName(client) : '—'}</span>
                            <span className="block text-xs text-ink-mute truncate">
                              <span className="tnum">{q.no}</span> · {q.id === 'q64320' ? t('Ouverte 3 fois · question sur le contreplaqué') : t(q.workType)}
                            </span>
                          </Link>
                        </td>
                        <td className="td whitespace-nowrap">
                          <PhoneLink phone={client?.phone} />
                        </td>
                        {showRep && (
                          <td className="td" title={repById(q.repId)?.name}>
                            <RepCell id={q.repId} nameFrom="2xl" />
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 md:gap-6">
        <Card
          className="xl:col-span-3"
          title={tx('today', 'Soumissions ouvertes')}
          icon={Eye}
          pad={false}
          actions={
            <Link to="/soumissions?vue=opened" className="text-2xs font-bold text-primary-press">
              {t('Voir tout')} <ArrowRight className="inline w-3 h-3" />
            </Link>
          }
        >
          {opened.length === 0 ? (
            <Empty icon={Eye} title={t('Aucune soumission ouverte récemment')} />
          ) : (
            <div className="h-full overflow-x-auto">
              <table className="w-full table-fixed">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th">{t('Client')}</th>
                    <th className="th w-24">{t('Soumission')}</th>
                    <th className="th w-40">{t('Téléphone')}</th>
                    <th className="th w-24 text-right" title={t('Nombre de fois que le client a ouvert la soumission')}>{t('Ouvertures')}</th>
                    <th className="th w-28 text-right">{t('Montant')}</th>
                    {showRep && <th className="th w-14 2xl:w-32" title={t('Représentant')}><span className="2xl:hidden">{t('Rep.')}</span><span className="hidden 2xl:inline">{t('Représentant')}</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {opened.map((q) => {
                    const client = clientById(q.clientId)
                    return (
                      <tr key={q.id} className="hover:bg-sand/60">
                        <td className="td">
                          <Link to={`/soumissions/${q.id}`} className="block text-ink font-medium truncate hover:underline">
                            {client ? fullName(client) : '—'}
                          </Link>
                        </td>
                        <td className="td tnum whitespace-nowrap">
                          <Link to={`/soumissions/${q.id}`} className="hover:underline">
                            {q.no}
                          </Link>
                        </td>
                        <td className="td whitespace-nowrap">
                          <PhoneLink phone={client?.phone} />
                        </td>
                        <td className="td text-right">
                          <span className="inline-flex items-center gap-1 text-primary-press font-semibold tnum">
                            <Eye className="w-3.5 h-3.5" />
                            {q.views}
                          </span>
                        </td>
                        <td className="td text-right font-semibold text-ink tnum whitespace-nowrap">{money(q.amount, false)}</td>
                        {showRep && (
                          <td className="td" title={repById(q.repId)?.name}>
                            <RepCell id={q.repId} nameFrom="2xl" />
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          className="xl:col-span-2"
          title={t('Nouveaux leads')}
          icon={Bot}
          pad={false}
          actions={
            <Link to="/leads" className="text-2xs font-bold text-primary-press">
              {t('Leads')} <ArrowRight className="inline w-3 h-3" />
            </Link>
          }
        >
          {newLeads.length === 0 ? (
            <Empty icon={Bot} title={t('Aucun nouveau lead')} />
          ) : (
            <div className="h-full overflow-x-auto">
              <table className="w-full table-fixed">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th">{t('Nom')}</th>
                    {/* QA #73: narrower phone and city columns, so the name has room (it also wraps to two lines). */}
                    <th className="th w-36">{t('Téléphone')}</th>
                    <th className="th w-[24%]">{t('Ville / RDV')}</th>
                    {showRep && <th className="th w-14 2xl:w-32" title={t('Représentant')}><span className="2xl:hidden">{t('Rep.')}</span><span className="hidden 2xl:inline">{t('Représentant')}</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {shownLeads.map((l) => {
                    // API mode: the lead's next visit from the agenda; the demo keeps the slot booked on this device.
                    const visit = API_MODE ? leadVisits.get(l.id) : undefined
                    const booked = API_MODE ? (visit ? visitLabel(visit.starts_at) : undefined) : l.booked && t(l.booked)
                    return (
                    <tr key={l.id} className="hover:bg-sand/60">
                      <td className="td">
                        <Link to={`/leads/${l.id}`} title={l.name} className="block text-ink font-medium line-clamp-2 break-words leading-snug hover:underline">
                          {l.name}
                        </Link>
                      </td>
                      <td className="td whitespace-nowrap">
                        <PhoneLink phone={l.phone} />
                      </td>
                      <td className="td">
                        <span className="line-clamp-1">{booked ? t('RDV · {date}', { date: booked }) : l.city || '—'}</span>
                      </td>
                      {showRep && <td className="td" title={repById(l.repId)?.name}>{l.repId ? <RepCell id={l.repId} nameFrom="2xl" /> : '—'}</td>}
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <AppointmentDrawer a={openAppt} onClose={() => setOpenAppt(null)} onEdit={(a) => navigate(`/agenda?modifier=${a.id}`)} />
    </Page>
  )
}

/** A phone number that dials on tap (« — » when there is none). */
function PhoneLink({ phone }: { phone?: string }) {
  if (!phone) return <span className="text-ink-faint">—</span>
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-secondary hover:text-primary-press tnum">
      <Phone className="w-3.5 h-3.5 shrink-0 text-ink-mute" />
      {phone}
    </a>
  )
}

/** The rep's avatar and first name; with `nameFrom="xl"` the name only shows on wide screens (narrow columns). */
function RepCell({ id, nameFrom }: { id: string; nameFrom?: 'xl' | '2xl' }) {
  const rep = repById(id)
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap min-w-0 max-w-full">
      <RepAvatar id={id} size="xs" />
      <span className={cn('truncate', nameFrom === 'xl' && 'hidden xl:inline', nameFrom === '2xl' && 'hidden 2xl:inline')}>{rep?.first ?? '—'}</span>
    </span>
  )
}

/** « Jeu. 22 oct. · 9 h 00 » for an appointment's start, at the agenda's time zone. */
function visitLabel(iso: string) {
  const d = new Date(iso)
  const en = getLang() === 'en'
  const day = d.toLocaleDateString(en ? 'en-CA' : 'fr-CA', { timeZone: AGENDA_TZ, weekday: 'short', day: 'numeric', month: 'short' })
  const c = agendaClock(d)
  const time = en ? d.toLocaleTimeString('en-CA', { timeZone: AGENDA_TZ, hour: 'numeric', minute: '2-digit' }) : `${c.h} h ${String(c.min).padStart(2, '0')}`
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${time}`
}

const VISIT_TYPES: ApiAppointment['type'][] = ['estimation', 'inspection', 'signature', 'client_revisit']
/** Longest range one GET /appointments call may cover. */
const VISIT_RANGE_DAYS = 93

/**
 * API mode: the next visit of each given lead, from one GET /appointments call over the coming weeks (instead of
 * one call per lead). Empty in demo mode.
 */
function useLeadVisits(leadIds: string[]): Map<string, ApiAppointment> {
  const key = leadIds.join(',')
  const [list, setList] = useState<ApiAppointment[]>([])
  useEffect(() => {
    if (!API_MODE || !key) return
    let live = true
    const from = new Date()
    const to = new Date(from.getTime() + VISIT_RANGE_DAYS * 864e5)
    api.listAppointments({ from: from.toISOString(), to: to.toISOString(), kind: 'visit' }).then(
      (a) => live && setList(a),
      (e) => console.warn('Loading the new leads visits failed', e),
    )
    return () => {
      live = false
    }
  }, [key])
  return useMemo(() => {
    const wanted = new Set(key.split(','))
    const out = new Map<string, ApiAppointment>()
    for (const a of [...list].sort((x, y) => x.starts_at.localeCompare(y.starts_at)))
      if (a.lead_id && wanted.has(a.lead_id) && VISIT_TYPES.includes(a.type) && !out.has(a.lead_id)) out.set(a.lead_id, a)
    return out
  }, [list, key])
}
