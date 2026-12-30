/**
 * Agenda appointment drawers: details (edit / move / cancel) and the booking form
 * (create or edit, pre-filled from a quote with `?nouveau=<quote>`).
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Ban, Bell, BellOff, CalendarClock, CalendarPlus, Clock, FilePenLine, Info, MapPin, Navigation, Pencil, Phone, Sparkles, UserRound } from 'lucide-react'
import { MessageButton, type MessageCtx, smsContact } from '../../components/messaging'
import { Drawer, Field, RepAvatar } from '../../components/ui'
import { ComingSoon, Notice, confirmAction } from '../../components/states'
import { CLIENTS, QUOTES, clientById, clientLang, companyById, fullName, repById, type Quote, type Rep } from '../../data/mock'
import { addAppointment, removeAppointment, updateAppointment } from '../../data/store'
import { dayDate, dayFromIso, hourFromIso, isoAt, repConflicts, type AppointmentRecord } from '../../data/calendar'
import { useAccess } from '../../auth/access'
import { toast } from '../../lib/toast'
import { cn, formatHour, money } from '../../lib/utils'
import { DAY_END, DAY_START, TODAY_INDEX, capitalize, type CalEvent } from './calendar'
import { Select } from '../../components/filters'
import { inLang, locale, t } from '../../i18n'
import { API_MODE } from '../../api/config'
import { useRemoteList } from '../../data/remote-list'
import { leadById } from '../../data/leads'
import { API_VISIT_TYPES, ScheduleConflictError, appointmentReminderSteps, cancelAppointment, conflictLabel, saveVisit } from '../../data/agenda-api'
import type { ApiFollowUpStep, ClientNotification } from '../../api/types'
import { errorMessage } from '../../api/http'
import { APPOINTMENTS } from '../../data/mock'
import { useApp } from '../../context/AppContext'
import { companyUuid } from '../../data/api-sync'

/** "Mardi 20 octobre" for a day index. */
export const longDay = (day: number) => capitalize(dayDate(day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))


export function AppointmentDrawer({ a, onClose, onEdit }: { a: CalEvent | null; onClose: () => void; onEdit: (a: AppointmentRecord) => void }) {
  const access = useAccess()
  if (!a) {
    return (
      <Drawer open={false} onClose={onClose} title="">
        {null}
      </Drawer>
    )
  }
  const rep = repById(a.repId) ?? { id: a.repId, name: t('Non assigné'), first: '', color: 'data-9', company: 'all' as const }
  const quote = a.quoteNo ? QUOTES.find((q) => q.no === a.quoteNo) : a.clientId ? QUOTES.find((q) => q.clientId === a.clientId) : undefined
  const isAiLead = a.id === 'a6'
  const isNew = !!a.notes // booked in the app: show what was typed instead of guessing a client
  const lead = a.leadId ? leadById(a.leadId) : undefined
  // Demo data only: the mockup's appointments carry no client, so one is picked to fill the drawer. With the
  // backend an appointment never shows a client it isn't linked to.
  const guess = !API_MODE && !isAiLead && !isNew && !lead ? (CLIENTS.find((c) => c.city === a.city) ?? CLIENTS[(a.id.charCodeAt(1) * 7) % CLIENTS.length]) : undefined
  const client = a.clientId ? clientById(a.clientId) : quote ? clientById(quote.clientId) : guess
  // Only a real link (never the demo's guessed client).
  const profileLink = a.clientId ? `/clients/${a.clientId}` : quote ? `/clients/${quote.clientId}` : a.leadId ? `/leads/${a.leadId}` : undefined
  const name = client ? fullName(client) : lead ? lead.name : a.person ? a.person : isAiLead ? 'Catherine Drolet' : (a.notes?.split('\n')[0] ?? '—')
  const phone = client ? [client.phone, client.mobile].filter(Boolean).join(' · ') : (lead?.phone ?? a.personPhone ?? '')
  const address = client ? [`${client.no} ${client.street}`.trim(), client.city, client.postal].filter(Boolean).join(', ') : lead ? [lead.address, lead.city].filter(Boolean).join(', ') : a.city ? `${a.city}, QC` : ''
  // Own appointments always; other reps' with `calendar.moveOthers`.
  const canEdit = access.moveAppointment(a)
  const ctx: MessageCtx = {
    name,
    // QA #52: no person known → no first name (the template then drops « {prénom} » instead of writing « — »).
    first: name === '—' ? '' : name.split(' ')[0],
    // QA #51: the appointment's own company signs the text (a rep of both companies is « all »).
    company: companyById(a.companyId ?? (rep.company === 'all' ? 'toit' : rep.company)).name,
    rep: rep.first,
    quoteNo: quote?.no,
    lang: clientLang(client),
    contact: smsContact({ clientId: client?.id, leadId: lead?.id }),
    date: inLang(clientLang(client), () => t('{date} à {time}', { date: dayDate(a.day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }), time: formatHour(a.start) })),
    day: inLang(clientLang(client), () => dayDate(a.day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })),
    time: inLang(clientLang(client), () => formatHour(a.start)),
  }
  const cancel = async () => {
    const where = t('{city} · {day} à {time}.', { city: a.city || t(a.title), day: longDay(a.day), time: formatHour(a.start) })
    // With the server, the client (else the lead) can be texted in their thread; the box is read after the dialog.
    const canNotify = API_MODE && !!(a.clientId || a.leadId)
    let notify = canNotify
    const ok = await confirmAction({
      title: t('Annuler ce rendez-vous?'),
      body: canNotify ? (
        <>
          <span className="block">{where}</span>
          <label className="mt-3 flex items-center gap-2 text-sm text-ink-secondary">
            <input type="checkbox" defaultChecked onChange={(e) => (notify = e.target.checked)} className="accent-[var(--color-primary)]" />
            {t('Aviser le client par texto')}
          </label>
        </>
      ) : API_MODE ? (
        where
      ) : (
        `${where} ${t('Le client sera avisé par texto.')}`
      ),
      confirmLabel: t('Annuler le rendez-vous'),
      danger: true,
    })
    if (!ok) return
    let sent: ClientNotification | undefined
    if (API_MODE) {
      try {
        sent = await cancelAppointment(a.id, notify ? {} : undefined)
      } catch (e) {
        return toast(errorMessage(e))
      }
    } else removeAppointment(a.id)
    if (!sent) toast(t('Rendez-vous annulé'))
    else if (sent.status === 'sent' || sent.status === 'scheduled') toast(t('Rendez-vous annulé · client avisé par texto'))
    else toast(t('Rendez-vous annulé · texto non envoyé : {why}', { why: sent.status === 'not_sent' ? t(sent.reason) : sent.failure_reason ? t(sent.failure_reason) : t('échec de l’envoi') }))
    onClose()
  }
  const reminderOn = a.reminder !== false
  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {t(a.type)}
          {a.aiBooked && <Sparkles className="w-4 h-4 text-ink-mute" aria-label={t("Réservé par l'agent IA")} />}
        </span>
      }
    >
      <div className="p-5 space-y-5">
        <div className={cn('rounded-xl p-4 border-l-4', `bg-${rep.color} text-${rep.color}-ink border-${rep.color}-ink`)}>
          <p className="text-lg font-semibold">
            {/* QA #50: no leading « · » when the event has no city. */}
            {[a.city, a.title && t(a.title)].filter(Boolean).join(' · ') || t(a.type)}
          </p>
          <p className="text-sm mt-1 flex items-center gap-1.5">
            <Clock className="w-4 h-4" />
            {longDay(a.day)} · {formatHour(a.start)} – {formatHour(a.end)}
          </p>
        </div>
        {a.aiBooked && (
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-secondary">
            <Sparkles className="w-3.5 h-3.5" />
            {t("Réservé par l'agent IA")}
            <ComingSoon />
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="label-caps mb-1">{t('Représentant')}</p>
            <p className="flex items-center gap-2 font-semibold text-ink">
              <RepAvatar id={rep.id} />
              <span className="truncate">{rep.name}</span>
            </p>
          </div>
          <div>
            <p className="label-caps mb-1">{t('Client')}</p>
            {/* Opens the client's (or the lead's) page. */}
            {profileLink ? (
              <Link to={profileLink} onClick={onClose} className="block font-semibold text-primary-press hover:underline truncate">
                {name}
              </Link>
            ) : (
              <p className="font-semibold text-ink truncate">{name}</p>
            )}
          </div>
          {address && (
            <div className="col-span-2">
              <p className="label-caps mb-1">{t('Adresse')}</p>
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="text-ink-secondary flex items-center gap-1.5 hover:text-primary-press hover:underline">
                <MapPin className="w-4 h-4 text-ink-mute shrink-0" />
                {address}
              </a>
            </div>
          )}
          {phone && (
            <div className="col-span-2">
              <p className="label-caps mb-1">{t('Téléphone')}</p>
              <a href={`tel:${(client?.mobile ?? client?.phone ?? lead?.phone ?? '').replace(/[^\d+]/g, '')}`} className="text-ink-secondary flex items-center gap-1.5 hover:text-primary-press">
                <Phone className="w-4 h-4 text-ink-mute" />
                {phone}
              </a>
            </div>
          )}
        </div>
        {a.notes && (
          <div>
            <p className="label-caps mb-1">{t('Notes')}</p>
            <p className="text-sm text-ink-secondary whitespace-pre-line rounded-lg bg-sand/60 p-3">{a.notes}</p>
          </div>
        )}
        {quote && access.quote(quote) && (
          <Link to={`/soumissions/${quote.id}`} className="flex items-center gap-3 rounded-lg border border-hairline p-3 hover:border-primary">
            <FilePenLine className="w-5 h-5 text-ink-mute" />
            <p className="min-w-0 flex-1 text-sm font-semibold text-ink truncate">
              {quote.no} · {t(quote.workType)}
            </p>
            <span className="text-sm font-semibold tnum">{money(quote.amount, false)}</span>
          </Link>
        )}
        {API_MODE ? (
          <ApiReminderLine a={a} linked={!!(a.clientId || a.leadId)} />
        ) : (
          <p className={cn('text-xs flex items-center gap-1.5', reminderOn ? 'text-tone-good-ink' : 'text-ink-mute')}>
            {reminderOn ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            {reminderOn ? t('Rappel envoyé au client la veille (texto + courriel)') : t('Aucun rappel automatique')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <MessageButton kind="reminder" ctx={ctx} label={t('Rappel')} />
          <MessageButton kind="sms" ctx={ctx} label={t('Texto')} />
          {address && (
            <a className="btn btn-sm btn-secondary" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">
              <Navigation className="w-3.5 h-3.5" />
              {t('Itinéraire')}
            </a>
          )}
          {lead && (
            <Link to={`/leads/${lead.id}`} className="btn btn-sm btn-ghost">
              <UserRound className="w-3.5 h-3.5" />
              {t('Fiche du lead')}
            </Link>
          )}
          {client && access.client(client) && (
            <Link to={`/clients/${client.id}`} className="btn btn-sm btn-ghost">
              <UserRound className="w-3.5 h-3.5" />
              {t('Fiche client')}
            </Link>
          )}
        </div>
        {canEdit && (
          <div className="flex gap-2 pt-3 border-t border-hairline">
            <button className="btn btn-sm btn-secondary flex-1" onClick={() => onEdit(a)}>
              <CalendarClock className="w-4 h-4" />
              {t('Modifier / déplacer')}
            </button>
            <button className="btn btn-sm btn-ghost flex-1 hover:text-tone-critical-ink" onClick={cancel}>
              <Ban className="w-4 h-4" />
              {t('Annuler')}
            </button>
          </div>
        )}
      </div>
    </Drawer>
  )
}

/* ── Booking form ──────────────────────────────────────────────────────── */

export interface AppointmentPrefill {
  repId: string
  quoteId: string
  subject: string
  start: string
  end: string
  description: string
  slotNote: string
}

export const APPOINTMENT_TYPES = ['Estimation', 'Inspection', 'Revoir le client', 'Signature', 'Autre']

/** "Ville, type de travaux" */
function appointmentSubject(q: Quote) {
  const parts = q.workType.split('·').map((p) => p.trim())
  const work = q.company === 'toit' ? (parts[1] ?? parts[0]) : parts[0]
  return `${q.city}, ${t(work)}`
}

const isFree = (repId: string, day: number, h: number) => {
  const c = repConflicts(repId, day, h, h + 1)
  return !c.appointments.length && !c.absences.length && !c.busy.length && !c.unavailable.length
}

/** First free one-hour slot for a rep from tomorrow (Mon–Fri), skipping appointments, absences and busy blocks. */
function nextFreeSlot(repId: string) {
  for (let day = TODAY_INDEX + 1; day <= TODAY_INDEX + 21; day++) {
    if (dayDate(day).getDay() % 6 === 0) continue
    for (let h = 8; h <= 16; h++) if (isFree(repId, day, h)) return { day, h }
  }
  return { day: TODAY_INDEX + 1, h: 8 }
}

/** Builds the "create appointment" form defaults from a quote (`?nouveau=<quote>`). */
export function prefillFromQuote(q: Quote, repId = q.repId): AppointmentPrefill {
  const c = clientById(q.clientId)!
  const { day, h } = nextFreeSlot(repId)
  const phones = [c.phone, c.mobile].filter(Boolean).join(t(' · cell. '))
  return {
    repId,
    quoteId: q.id,
    subject: appointmentSubject(q),
    start: isoAt(day, h),
    end: isoAt(day, h + 1),
    description: `${fullName(c)}${c.company ? ` (${c.company})` : ''}\n${c.no}, ${c.street}, ${c.city} ${c.postal}\n${phones}`,
    slotNote: t('Prochaine plage libre : {date}, {time}', { date: dayDate(day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }), time: formatHour(h) }),
  }
}

/** Create (or edit, with `editing`) an appointment. */
/** datetime-local value → ms (local time), or null when incomplete or invalid. */
const localMs = (v: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  return Number.isNaN(d.getTime()) ? null : d.getTime()
}
/** Same, only for a real date (from 2000 on): not one a year is still being typed into (« 0202-… »). */
const realMs = (v: string): number | null => {
  const ms = localMs(v)
  return ms !== null && new Date(ms).getFullYear() >= 2000 ? ms : null
}
/** ms → datetime-local value (local time). */
const localIso = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export function AppointmentForm({
  open,
  onClose,
  onSaved,
  prefill,
  editing,
  reps,
}: {
  open: boolean
  onClose: () => void
  onSaved: (a: AppointmentRecord) => void
  prefill: AppointmentPrefill | null
  editing?: AppointmentRecord | null
  reps: Rep[]
}) {
  const editQuote = editing?.quoteNo ? QUOTES.find((q) => q.no === editing.quoteNo) : undefined
  const defaultSlot = nextFreeSlot(prefill?.repId ?? reps[0]?.id ?? 'jph')
  // A column clicked for someone who is not a rep of the company falls back to the first rep offered (QA #76).
  const [repId, setRepId] = useState(editing?.repId ?? (reps.some((r) => r.id === prefill?.repId) ? prefill!.repId! : reps[0]?.id) ?? '')
  const { scope } = useApp()
  const [quoteId, setQuoteId] = useState(editQuote?.id ?? prefill?.quoteId ?? '')
  // QA #50: the client of a visit with no quote (the API takes client_id); a quote brings its own client.
  const [clientId, setClientId] = useState(editing?.clientId ?? '')
  const [clientQuery, setClientQuery] = useState('')
  // Only the appointment's company: the server refuses a client of the other one.
  const pickRep = reps.find((r) => r.id === repId)
  const clientCompany = companyUuid(editing?.companyId ?? (scope !== 'all' ? scope : pickRep && pickRep.company !== 'all' ? pickRep.company : undefined))
  const clientSearch = useRemoteList('clients', API_MODE && !quoteId && clientQuery.trim().length >= 2 ? { search: clientQuery.trim(), company: clientCompany } : null, { limit: 8 })
  const pickedClient = clientId ? clientById(clientId) : undefined
  const [type, setType] = useState(editing?.type ?? 'Estimation')

  const [subject, setSubject] = useState(editing ? [editing.city, editing.title].filter(Boolean).join(', ') : (prefill?.subject ?? ''))
  const [start, setStart] = useState(editing ? isoAt(editing.day, editing.start) : (prefill?.start ?? isoAt(defaultSlot.day, defaultSlot.h)))
  const [end, setEnd] = useState(editing ? isoAt(editing.day, editing.end) : (prefill?.end ?? isoAt(defaultSlot.day, defaultSlot.h + 1)))
  /** Last known duration (ms), kept while the start date is mid-typing. */
  const lenRef = useRef<number | null>(null)
  const [description, setDescription] = useState(editing?.notes ?? prefill?.description ?? '')
  const [reminder, setReminder] = useState(editing ? editing.reminder !== false : true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** API mode: the server's 409 SCHEDULE_CONFLICT (the rep is busy); « Réserver quand même » resends with force. */
  const [conflict, setConflict] = useState<{ slot: string; list: ReturnType<typeof conflictLabel>[] } | null>(null)
  // Any change to the slot or the rep asks the server again before booking over a conflict.
  const slot = `${repId}|${start}|${end}`
  const serverConflicts = conflict?.slot === slot ? conflict.list : null
  const typeOptions = API_MODE ? API_VISIT_TYPES : APPOINTMENT_TYPES

  // With the server: the chosen rep's latest quotes (read for this picker); demo: those in memory.
  const repList = useRemoteList('quotes', API_MODE && repId ? { rep: repId } : null, { limit: 30 })
  const repQuotes = repList.enabled ? repList.rows : QUOTES.filter((q) => reps.some((r) => r.id === q.repId))
  const fromQuote = prefill ? QUOTES.find((q) => q.id === prefill.quoteId) : editQuote
  const quoteOptions = [
    { value: '', label: t('Aucune') },
    ...[...(fromQuote ? [fromQuote] : []), ...repQuotes.filter((q) => q.id !== fromQuote?.id).slice(0, 30)].map((q) => ({ value: q.id, label: `${q.no} · ${fullName(clientById(q.clientId)!)}` })),
  ]

  const day = start ? dayFromIso(start) : 0
  const s = start ? hourFromIso(start) : 0
  const e = end ? hourFromIso(end) : 0
  const sameDay = !!end && dayFromIso(end) === day
  const c = start && end ? repConflicts(repId, day, s, sameDay ? e : DAY_END, editing?.id) : null
  const warnings = c
    ? [
        ...c.absences.map((x) => t('Absence : {reason}', { reason: t(x.reason) })),
        ...c.unavailable.map(() => t('Plage marquée non disponible')),
        ...c.busy.map((b) => t('Occupé dans son agenda externe ({from} – {to})', { from: formatHour(b.start), to: formatHour(b.end) })),
        ...c.appointments.map((x) => t('Déjà un rendez-vous : {what} à {time}', { what: x.city || t(x.title), time: formatHour(x.start) })),
      ]
    : []

  const save = async (force = false) => {
    if (busy) return
    const [city, ...rest] = subject.split(',')
    if (!city.trim()) return setError(t('Indiquez la ville et le type de travaux.'))
    if (!start || !end) return setError(t('Indiquez la date et l’heure.'))
    if (sameDay && e <= s) return setError(t('L’heure de fin doit être après l’heure de début.'))
    if (s < DAY_START - 1 || s >= DAY_END) return setError(t('Choisissez une heure entre {from} et {to}.', { from: formatHour(DAY_START), to: formatHour(DAY_END) }))
    const quote = QUOTES.find((q) => q.id === quoteId)
    if (API_MODE) {
      setError('')
      setBusy(true)
      try {
        const row = await saveVisit({
          editingId: editing?.id,
          repId,
          day,
          start: s,
          end: sameDay ? e : s + 1,
          type,
          subject: subject.trim(),
          description,
          quoteId: quoteId || undefined,
          clientId: quoteId ? undefined : clientId || undefined,
          leadId: editing?.leadId,
          scope,
          force,
        })
        setConflict(null)
        toast(editing ? t('Rendez-vous mis à jour') : t('Rendez-vous créé'))
        const saved = APPOINTMENTS.find((x) => x.id === row.id) as AppointmentRecord | undefined
        if (saved) onSaved(saved)
        onClose()
      } catch (err) {
        if (err instanceof ScheduleConflictError) setConflict({ slot, list: err.conflicts.map(conflictLabel) })
        else setError(errorMessage(err))
      } finally {
        setBusy(false)
      }
      return
    }
    const fields: Omit<AppointmentRecord, 'id'> = {
      repId,
      day,
      start: s,
      end: sameDay ? e : s + 1,
      title: rest.join(',').trim() || t(type),
      city: city.trim(),
      type,
      quoteNo: quote?.no,
      clientId: quote?.clientId,
      reminder,
      notes: description.trim() || undefined,
      aiBooked: editing?.aiBooked,
    }
    if (editing) {
      const moved = editing.day !== day || editing.start !== s || editing.repId !== repId
      updateAppointment(editing.id, fields)
      toast(moved ? t('Rendez-vous déplacé — client avisé') : t('Rendez-vous mis à jour'))
      onSaved({ ...editing, ...fields })
    } else {
      const created = addAppointment(fields) as AppointmentRecord
      toast(reminder ? t('Rendez-vous créé · confirmation envoyée au client') : t('Rendez-vous créé'))
      onSaved(created)
    }
    onClose()
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {editing ? <Pencil className="w-4 h-4" /> : <CalendarPlus className="w-4 h-4" />}
          {editing ? t('Modifier le rendez-vous') : t('Créer un rendez-vous')}
        </span>
      }
    >
      <div className="p-5 space-y-4">
        {fromQuote && (
          <p className="text-xs font-semibold text-primary-press flex items-center gap-1.5">
            <FilePenLine className="w-3.5 h-3.5" />
            {t('Depuis {no}', { no: fromQuote.no })}
          </p>
        )}
        <Field label={t('Sujet')}>
          <input id="rdv-sujet" className="form-input" value={subject} placeholder={t('Ville, type de travaux')} onChange={(ev) => setSubject(ev.target.value)} />
        </Field>
        <Field label={t('Type')}>
          <Select value={type} onChange={setType} options={typeOptions.map((x) => ({ value: x, label: t(x) }))} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('Date début')}>
            <input
              id="rdv-debut"
              type="datetime-local"
              className="form-input"
              value={start}
              onChange={(ev) => {
                const v = ev.target.value
                // QA #91: the end keeps the same duration when the start moves. While a year is being typed the value
                // passes through dates like 0002-…; the end only moves once the start is a real date, using the
                // duration measured before the edit (the end used to come out invalid and show empty).
                // The duration is measured only between two real dates, and kept while the start is half-typed
                // (a start like 0202-… gave an end in year 3852).
                const a = realMs(start), z = realMs(end)
                if (a !== null && z !== null && z > a) lenRef.current = z - a
                const s = realMs(v)
                if (s !== null) setEnd(localIso(s + (lenRef.current ?? 3600000)))
                setStart(v)
              }}
            />
          </Field>
          <Field label={t('Date fin')}>
            <input id="rdv-fin" type="datetime-local" className="form-input" value={end} onChange={(ev) => setEnd(ev.target.value)} />
          </Field>
        </div>
        <Field label={t('Soumission')}>
          <Select
            value={quoteId}
            onChange={(id) => {
              setQuoteId(id)
              const q = QUOTES.find((x) => x.id === id)
              if (q && !editing) {
                // "Ville, Type" + name, address, phone from the linked quote
                const p = prefillFromQuote(q, repId)
                setSubject(p.subject)
                setDescription(p.description)
              }
            }}
            options={quoteOptions}
          />
        </Field>
        {API_MODE && !quoteId && !editing?.leadId && (
          <Field label={t('Client (facultatif)')}>
            {clientId ? (
              <div className="flex items-center gap-2 form-input">
                <UserRound className="w-4 h-4 text-ink-mute shrink-0" />
                <span className="flex-1 min-w-0 truncate">{pickedClient ? fullName(pickedClient) : t('Client lié')}</span>
                <button type="button" className="text-xs font-semibold text-primary-press" onClick={() => setClientId('')}>
                  {t('Retirer')}
                </button>
              </div>
            ) : (
              <div className="relative">
                <input className="form-input" value={clientQuery} onChange={(ev) => setClientQuery(ev.target.value)} placeholder={t('Rechercher un client (nom, téléphone)…')} aria-label={t('Rechercher un client')} />
                {clientQuery.trim().length >= 2 && (
                  <ul className="absolute z-20 left-0 right-0 mt-1 bg-white rounded-lg shadow-float border border-hairline max-h-56 overflow-y-auto">
                    {clientSearch.loading ? (
                      <li className="px-3 py-2 text-sm text-ink-mute">{t('Chargement…')}</li>
                    ) : clientSearch.rows.length === 0 ? (
                      <li className="px-3 py-2 text-sm text-ink-mute">{t('Aucun client trouvé')}</li>
                    ) : (
                      clientSearch.rows.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm hover:bg-sand"
                            onClick={() => {
                              setClientId(c.id)
                              setClientQuery('')
                            }}
                          >
                            <span className="font-medium text-ink">{fullName(c)}</span>
                            <span className="block text-xs text-ink-mute truncate">{[c.phone, c.city].filter(Boolean).join(' · ')}</span>
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>
            )}
          </Field>
        )}
        <Field label={t('Représentant')}>
          <Select value={repId} onChange={setRepId} options={reps.map((r) => ({ value: r.id, label: r.name, icon: <RepAvatar id={r.id} size="xs" /> }))} disabled={reps.length < 2} />
        </Field>
        {prefill && !editing && repId === prefill.repId && (
          <p className="text-xs text-ink-mute flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" />
            {prefill.slotNote}
          </p>
        )}
        {/* QA #49: once the server has answered, its list of conflicts is the one warning shown. */}
        {warnings.length > 0 && !serverConflicts && (
          <Notice>
            <p className="font-semibold">{t('{name} n’est pas disponible à ce moment :', { name: repById(repId)?.first ?? '' })}</p>
            <ul className="list-disc pl-4 mt-1 space-y-0.5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Notice>
        )}
        <Field label={t('Description')}>
          <textarea id="rdv-description" rows={4} className="form-input h-auto py-2.5" value={description} placeholder={t('Nom du client, adresse, téléphone')} onChange={(ev) => setDescription(ev.target.value)} />
        </Field>
        {/* No reminder sending with the backend yet. */}
        {!API_MODE && (
        <label className="flex items-start gap-2 text-sm text-ink-secondary">
          <input id="rdv-rappel" type="checkbox" checked={reminder} onChange={(ev) => setReminder(ev.target.checked)} className="accent-[var(--color-primary)] mt-1" />
          <span>
            {t('Confirmation + rappel la veille')}
            <span className="block text-xs text-ink-mute">{t('Texto et courriel au client, la veille à 17 h')}</span>
          </span>
        </label>
        )}
        {serverConflicts && (
          <Notice tone="critical">
            <p className="font-semibold">{t('{name} est déjà occupé à ce moment :', { name: repById(repId)?.first ?? t('Le représentant') })}</p>
            <ul className="list-disc pl-4 mt-1 space-y-0.5">
              {serverConflicts.map((c, i) => (
                <li key={i}>
                  {c.sameDay ? c.when : `${longDay(c.day)} · ${c.when}`} · {c.what ?? t('Occupé')}
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {error && <Notice tone="critical">{error}</Notice>}
        <button className="btn btn-md btn-primary w-full" onClick={() => void save(!!serverConflicts)} disabled={!repId || busy}>
          <CalendarPlus className="w-4 h-4" />
          {serverConflicts || (!API_MODE && warnings.length) ? t('Réserver quand même') : t('Enregistrer')}
        </button>
      </div>
    </Drawer>
  )
}

const reminderWhen = (s: ApiFollowUpStep) => {
  const day = s.offset_days === 0 ? t('le jour même') : s.offset_days === -1 ? t('la veille') : t('{n} jours avant', { n: -s.offset_days })
  const [h, m] = s.send_time.split(':').map(Number)
  return t('{channel} {day} à {time}', { channel: s.channel === 'sms' ? t('texto') : t('courriel'), day, time: formatHour(h + (m || 0) / 60) })
}

/**
 * #31 with the server: the reminders the follow-up job will really send for this appointment, from the company's
 * appointment steps (Paramètres › Suivis automatiques). Nothing is sent to an appointment with no client or lead.
 */
function ApiReminderLine({ a, linked }: { a: CalEvent; linked: boolean }) {
  const company = a.companyId
  const [loaded, setLoaded] = useState<{ company: string | undefined; steps: ApiFollowUpStep[] | null } | null>(null)
  useEffect(() => {
    const p = linked ? appointmentReminderSteps(company) : undefined
    if (!p) return
    let live = true
    p.then(
      (steps) => live && setLoaded({ company, steps }),
      () => live && setLoaded({ company, steps: null }),
    )
    return () => {
      live = false
    }
  }, [company, linked])
  const done = a.status === 'cancelled' || a.status === 'completed'
  if (!linked || done) return <p className="text-xs flex items-center gap-1.5 text-ink-mute"><BellOff className="w-3.5 h-3.5" />{t('Aucun rappel automatique')}</p>
  const steps = loaded && loaded.company === company ? loaded.steps : undefined
  if (steps === undefined || steps === null) return null // loading, or the steps can't be read: say nothing
  const on = steps.length > 0
  return (
    <p className={cn('text-xs flex items-center gap-1.5', on ? 'text-tone-good-ink' : 'text-ink-mute')}>
      {on ? <Bell className="w-3.5 h-3.5 shrink-0" /> : <BellOff className="w-3.5 h-3.5 shrink-0" />}
      {on ? t('Rappel au client : {when}', { when: steps.map(reminderWhen).join(', ') }) : t('Aucun rappel automatique')}
    </p>
  )
}
