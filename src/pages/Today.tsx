import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Bot, CalendarCheck2, CalendarDays, Check, Eye, Phone, PhoneCall } from 'lucide-react'
import { AccentText, Card, Empty, Page, RepAvatar, Stat } from '../components/ui'
import { inScope, useApp } from '../context/AppContext'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { firstName } from '../auth/session'
import { useStore } from '../data/store'
import { openCreate } from '../lib/create'
import { TODAY_DAY } from '../data/calendar'
import { leadBucket, leadById } from '../data/leads'
import { APPOINTMENTS, LEADS, ME, QUOTES, REPS, clientById, fullName, repById } from '../data/mock'
import { API_MODE } from '../api/config'
import { scopeReps as scopeRepsOf } from '../data/reps'
import { GroupSummaryCard } from '../components/GroupSummary'
import { t, tx } from '../i18n'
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
  const [done, setDone] = useState<Set<string>>(new Set())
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

  const followUps = (() => {
    const pending = QUOTES.filter((q) => (q.status === 'À rappeler' || q.status === 'Rappel courriel envoyé') && canSeeQuote(q))
    if (mode !== 'admin') return pending.slice(0, 6)
    const first = API_MODE ? undefined : QUOTES[0]
    if (!first) return pending.slice(0, 6)
    return [first, ...pending.filter((q) => q.id !== first.id)].filter((q) => inScope(scope, q.company) && access.quote(q)).slice(0, 6)
  })()

  const opened = QUOTES.filter((q) => q.views > 0 && q.lastViewed && (q.status === 'En soumission' || q.status === 'Rappel courriel envoyé') && canSeeQuote(q))
    .sort((a, b) => (b.lastViewed ?? '').localeCompare(a.lastViewed ?? '') || b.views - a.views)
    .slice(0, 5)

  // The leads of the Leads tab's « Nouveaux » list, most recent first.
  const newLeads = LEADS.filter((l) => leadBucket(l) === 'new' && inScope(scope, l.company) && access.lead(l)).sort((a, b) => ((b.receivedAt ?? b.received) > (a.receivedAt ?? a.received) ? 1 : -1))

  const toggleDone = (id: string) =>
    setDone((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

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
        <Stat iconSide label={t('Suivis à faire')} value={followUps.length - done.size} icon={PhoneCall} />
        <Stat iconSide label={t('Ouvertes')} value={opened.length} icon={Eye} />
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
                  const name = client ? fullName(client) : (lead?.name ?? '—')
                  const phone = client?.phone ?? lead?.phone
                  return (
                    <tr key={a.id}>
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

        <Card className="xl:col-span-2" title={t('Suivis à faire')} icon={PhoneCall} pad={false}>
          {followUps.length === 0 ? (
            <Empty icon={PhoneCall} title={t('Aucun suivi en attente')} />
          ) : (
            <div className="h-full overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th w-10">
                      <span className="sr-only">{t('Fait')}</span>
                    </th>
                    <th className="th">{t('Client')}</th>
                    <th className="th">{t('Téléphone')}</th>
                    {showRep && <th className="th">{t('Représentant')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {followUps.map((q) => {
                    const client = clientById(q.clientId)
                    const isDone = done.has(q.id)
                    return (
                      <tr key={q.id} className={cn(isDone && 'opacity-50')}>
                        <td className="td pr-0">
                          <button
                            aria-label={t('Marquer fait')}
                            onClick={() => toggleDone(q.id)}
                            className={cn('w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0', isDone ? 'bg-tone-good border-tone-good text-white' : 'border-hairline-strong hover:border-ink')}
                          >
                            {isDone && <Check className="w-3 h-3" />}
                          </button>
                        </td>
                        <td className="td">
                          <Link to={`/soumissions/${q.id}`} className="block min-w-0 hover:underline">
                            <span className={cn('block text-ink font-medium truncate max-w-[14rem]', isDone && 'line-through')}>{client ? fullName(client) : '—'}</span>
                            <span className="block text-xs text-ink-mute truncate max-w-[14rem]">
                              <span className="tnum">{q.no}</span> · {q.id === 'q64320' ? t('Ouverte 3 fois · question sur le contreplaqué') : t(q.workType)}
                            </span>
                          </Link>
                        </td>
                        <td className="td whitespace-nowrap">
                          <PhoneLink phone={client?.phone} />
                        </td>
                        {showRep && (
                          <td className="td">
                            <RepCell id={q.repId} />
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
        <Card className="xl:col-span-3" title={tx('today', 'Soumissions ouvertes')} icon={Eye} pad={false}>
          {opened.length === 0 ? (
            <Empty icon={Eye} title={t('Aucune soumission ouverte récemment')} />
          ) : (
            <div className="h-full overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th">{t('Client')}</th>
                    <th className="th">{t('Soumission')}</th>
                    <th className="th">{t('Téléphone')}</th>
                    <th className="th text-right" title={t('Nombre de fois que le client a ouvert la soumission')}>{t('Ouvertures')}</th>
                    <th className="th text-right">{t('Montant')}</th>
                    {showRep && <th className="th">{t('Représentant')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {opened.map((q) => {
                    const client = clientById(q.clientId)
                    return (
                      <tr key={q.id} className="hover:bg-sand/60">
                        <td className="td">
                          <Link to={`/soumissions/${q.id}`} className="block text-ink font-medium truncate max-w-[14rem] hover:underline">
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
                          <td className="td">
                            <RepCell id={q.repId} />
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
              <table className="w-full">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="th">{t('Nom')}</th>
                    <th className="th">{t('Téléphone')}</th>
                    <th className="th">{t('Ville / RDV')}</th>
                    {showRep && <th className="th">{t('Représentant')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {newLeads.slice(0, 5).map((l) => (
                    <tr key={l.id} className="hover:bg-sand/60">
                      <td className="td">
                        <Link to={`/leads/${l.id}`} className="block text-ink font-medium truncate max-w-[12rem] hover:underline">
                          {l.name}
                        </Link>
                      </td>
                      <td className="td whitespace-nowrap">
                        <PhoneLink phone={l.phone} />
                      </td>
                      <td className="td">
                        <span className="line-clamp-1">{l.booked ? t('RDV · {date}', { date: t(l.booked) }) : l.city || '—'}</span>
                      </td>
                      {showRep && <td className="td">{l.repId ? <RepCell id={l.repId} /> : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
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
function RepCell({ id, nameFrom }: { id: string; nameFrom?: 'xl' }) {
  const rep = repById(id)
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap min-w-0 max-w-full">
      <RepAvatar id={id} size="xs" />
      <span className={cn('truncate', nameFrom === 'xl' && 'hidden xl:inline')}>{rep?.first ?? '—'}</span>
    </span>
  )
}
