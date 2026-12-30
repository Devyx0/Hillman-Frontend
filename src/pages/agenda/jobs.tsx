/**
 * Agenda production pieces: job drawer (jour de travaux), "Planifier" drawer (work days linked to a
 * signed quote), rep absences, the "À planifier" and absences panels, and the Gouttières work order
 * (bon de travail).
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Ban, CalendarCheck2, CalendarRange, CalendarX2, ClipboardList, CloudRain, FilePenLine, ImageIcon, LoaderCircle, MapPin, Package, Pencil, Phone, Printer, Trash2 } from 'lucide-react'
import { Badge, Card, CompanyBadge, Drawer, Empty, Field, RepAvatar } from '../../components/ui'
import { NoAccess, Notice, confirmAction } from '../../components/states'
import { Select } from '../../components/filters'
import { inScope, useApp } from '../../context/AppContext'
import { useAuth } from '../../auth/AuthContext'
import { useAccess } from '../../auth/access'
import { APPOINTMENTS, clientById, companyById, fullName, repById, type Quote, type Tone } from '../../data/mock'
import { quoteById, quoteByNo, useStore } from '../../data/store'
import { colourLine, getDraft } from '../../data/quote-builder'
import { AnnotatedPhoto, orderPhotos } from '../../components/AnnotatedPhoto'
import {
  jobHasDeposit,
  ABSENCES,
  ABSENCE_REASONS,
  MATERIAL_STATUSES,
  addAbsence,
  dayDate,
  dayFromIso,
  dayIso,
  jobQuote,
  removeAbsence,
  scheduleJob,
  unscheduleJob,
  unscheduledWork,
  updateAbsence,
  type Absence,
  type JobRecord,
  type UnscheduledItem,
} from '../../data/calendar'
import { toast } from '../../lib/toast'
import { cn, formatHour, money } from '../../lib/utils'
import { locale, t } from '../../i18n'
import { agendaReps, TODAY_INDEX } from './calendar'
import { API_MODE } from '../../api/config'
import { useRemoteList } from '../../data/remote-list'
import { companyUuid } from '../../data/api-sync'
import { errorMessage } from '../../api/http'
import { absenceConflicts, cancelAppointment, conflictLabel, ensureQuoteWorkDays, quoteWorkDaysPending, saveAbsence, saveWorkDays } from '../../data/agenda-api'
import * as api from '../../api/endpoints'
import type { ApiQuote, QuotePhoto as ApiPhoto } from '../../api/types'
import type { QuotePhoto, Shape } from '../../data/quote-builder'

/** "lun. 21 oct." */
export const shortDay = (day: number) => dayDate(day).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })
/** "lun. 21 oct. → mar. 22 oct. · 2 jours" */
export const dayRange = (start: number, days: number) => (days > 1 ? `${shortDay(start)} → ${shortDay(start + days - 1)} · ${t('{n} jours', { n: days })}` : shortDay(start))

const STAGE_TONE: Record<string, Tone> = { 'À planifier': 'warn', Planifié: 'info', 'En cours': 'accent', Terminé: 'good', Facturé: 'neutral', Payé: 'good' }
const MATERIAL_TONE: Record<string, Tone> = { 'À commander': 'critical', Commandés: 'warn', Livrés: 'good' }

/**
 * A job whose quote is not among the quotes loaded on this device (an older one, or not loaded yet): looked up on the
 * server by its number when clicked, then opened. Demo mode: the number only.
 */
function QuoteByNoLink({ no }: { no: string }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!API_MODE || !no) return no ? <p className="text-xs text-ink-mute">{t('Soumission {no}', { no })}</p> : null
  const open = async () => {
    if (busy) return
    setBusy(true)
    try {
      const hit = (await api.listQuotes({ search: no, limit: 20 })).items.find((x) => x.display_number === no)
      if (hit) navigate(`/soumissions/${hit.id}`)
      else toast(t('Soumission {no} introuvable.', { no }))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button onClick={() => void open()} disabled={busy} className="w-full flex items-center gap-3 rounded-lg border border-hairline p-3 hover:border-primary text-left">
      {busy ? <LoaderCircle className="w-5 h-5 text-ink-mute animate-spin" /> : <FilePenLine className="w-5 h-5 text-ink-mute" />}
      <span className="min-w-0 flex-1 text-sm font-semibold text-ink truncate">
        {t('Ouvrir la soumission')} {no}
      </span>
    </button>
  )
}

/* ── Job drawer ────────────────────────────────────────────────────────── */

export function JobDrawer({ job, onClose, onSchedule, onWorkOrder }: { job: JobRecord | null; onClose: () => void; onSchedule: (j: JobRecord) => void; onWorkOrder: (j: JobRecord) => void }) {
  const { can } = useAuth()
  const access = useAccess()
  useStore()
  if (!job || !access.job(job)) return null
  const found = jobQuote(job)
  const quote = found && access.quote(found) ? found : undefined
  const remove = async () => {
    const ok = await confirmAction({ title: t('Retirer ce travail du calendrier?'), body: t('{client} · {no} retourne dans « À planifier ».', { client: job.client, no: job.quoteNo }), confirmLabel: t('Retirer'), danger: true })
    if (!ok) return
    if (API_MODE) {
      // The work day is cancelled on the server; the signed quote shows again in « À planifier ».
      try {
        await cancelAppointment(job.id)
      } catch (e) {
        return toast(errorMessage(e))
      }
    } else unscheduleJob(job.id)
    toast(t('Travail retiré du calendrier'))
    onClose()
  }
  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <CalendarRange className="w-4 h-4" />
          {t('Jour de travaux')}
        </span>
      }
    >
      <div className="p-5 space-y-5">
        <div className={cn('rounded-xl p-4 border-l-4', companyById(job.company).tone)}>
          <p className="text-lg font-semibold">
            {job.client} · {job.quoteNo}
          </p>
          <p className="text-sm mt-1">{t(job.work)}</p>
          {job.startDay !== undefined && (
            <p className="text-sm mt-1 flex items-center gap-1.5">
              <CalendarRange className="w-4 h-4" />
              {dayRange(job.startDay, job.days)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <CompanyBadge id={job.company} />
          <Badge tone={STAGE_TONE[job.stage] ?? 'neutral'} dot>
            {t(job.stage)}
          </Badge>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="label-caps mb-1">{t('Ville')}</p>
            <p className="font-semibold text-ink flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-ink-mute" />
              {job.city}
            </p>
          </div>
          {/* No backend field for materials / deposit: in API mode these would only show defaults. */}
          {!API_MODE && (
            <div>
              <p className="label-caps mb-1">{t('Matériaux')}</p>
              <Badge tone={MATERIAL_TONE[job.materials] ?? 'neutral'}>{t(job.materials)}</Badge>
            </div>
          )}
          {!API_MODE && jobHasDeposit(job) && (
            <div>
              <p className="label-caps mb-1">{t('Dépôt')}</p>
              <Badge tone={job.deposit ? 'good' : 'warn'}>{job.deposit ? t('Reçu') : t('Non reçu')}</Badge>
            </div>
          )}
          {job.crew && (
            <div>
              <p className="label-caps mb-1">{t('Équipe')}</p>
              <p className="font-semibold text-ink">{job.crew}</p>
            </div>
          )}
          {job.weather && (
            <div className="col-span-2">
              <p className="label-caps mb-1">{t('Météo')}</p>
              <p className="text-ink-secondary flex items-center gap-1.5">
                <CloudRain className="w-4 h-4 text-ink-mute" />
                {t(job.weather)}
              </p>
            </div>
          )}
          {job.notes && (
            <div className="col-span-2">
              <p className="label-caps mb-1">{t('Notes')}</p>
              <p className="text-ink-secondary whitespace-pre-line">{job.notes}</p>
            </div>
          )}
        </div>
        {quote ? (
          <Link to={`/soumissions/${quote.id}`} className="flex items-center gap-3 rounded-lg border border-hairline p-3 hover:border-primary">
            <FilePenLine className="w-5 h-5 text-ink-mute" />
            <p className="min-w-0 flex-1 text-sm font-semibold text-ink truncate">
              {t('Ouvrir la soumission')} {quote.no}
            </p>
            <span className="text-sm font-semibold tnum">{money(quote.amount, false)}</span>
          </Link>
        ) : found ? null : (
          <QuoteByNoLink no={job.quoteNo} />
        )}
        <div className="flex flex-wrap gap-2 pt-3 border-t border-hairline">
          {job.company === 'sg' && (
            <button className="btn btn-sm btn-secondary" onClick={() => onWorkOrder(job)}>
              <ClipboardList className="w-4 h-4" />
              {t('Bon de travail')}
            </button>
          )}
          {can('jobs.schedule') && (
            <>
              <button className="btn btn-sm btn-secondary" onClick={() => onSchedule(job)}>
                <Pencil className="w-4 h-4" />
                {t('Modifier la planification')}
              </button>
              <button className="btn btn-sm btn-ghost hover:text-tone-critical-ink" onClick={remove}>
                <CalendarX2 className="w-4 h-4" />
                {t('Retirer du calendrier')}
              </button>
            </>
          )}
        </div>
      </div>
    </Drawer>
  )
}

/* ── Schedule drawer ───────────────────────────────────────────────────── */

export type ScheduleTarget = { job?: JobRecord; quote?: Quote }

const defaultDays = (company: string) => (company === 'toit' ? 2 : company === 'reno' ? 5 : 1)

export function ScheduleDrawer({ target, onClose, onSaved }: { target: ScheduleTarget | null; onClose: () => void; onSaved: (j: JobRecord) => void }) {
  if (!target) return null
  return <ScheduleForm target={target} onClose={onClose} onSaved={onSaved} />
}

function ScheduleForm({ target, onClose, onSaved }: { target: ScheduleTarget; onClose: () => void; onSaved: (j: JobRecord) => void }) {
  const { can } = useAuth()
  const { job, quote } = target
  const company = job?.company ?? quote!.company
  const [days, setDays] = useState(job?.days ?? defaultDays(company))
  const [start, setStart] = useState(dayIso(job?.startDay ?? TODAY_INDEX + 1))
  const [weather, setWeather] = useState(job?.weather ?? '')
  const [materials, setMaterials] = useState(job?.materials ?? 'À commander')
  const [deposit, setDeposit] = useState(job?.deposit ?? false)
  const [notes, setNotes] = useState(job?.notes ?? '')
  const [crew, setCrew] = useState(job?.crew ?? '')
  const title = job ? `${job.client} · ${job.quoteNo}` : `${fullName(clientById(quote!.clientId)!)} · ${quote!.no}`
  const startDay = start ? dayFromIso(start) : TODAY_INDEX

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (busy) return
    let saved: JobRecord | undefined
    if (API_MODE) {
      // Work days: on a signed quote (422 otherwise), no representative, the crew in crew_label.
      setBusy(true)
      setError('')
      try {
        saved = await saveWorkDays({ jobId: job?.id, quoteId: quote?.id ?? job?.quoteId, startDay, days, crew, notes, materials, deposit, weather })
      } catch (e) {
        return setError(errorMessage(e))
      } finally {
        setBusy(false)
      }
    } else saved = scheduleJob({ jobId: job?.id, quoteId: quote?.id, startDay, days, weather, materials, deposit, notes })
    if (!saved) return
    toast(t('{client} planifié · {when}', { client: saved.client, when: shortDay(startDay) }))
    onSaved(saved)
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <CalendarCheck2 className="w-4 h-4" />
          {job?.startDay !== undefined ? t('Modifier la planification') : t('Planifier les travaux')}
        </span>
      }
    >
      {!can('jobs.schedule') ? (
        <NoAccess>{t('Seuls les administrateurs et la coordonnatrice peuvent planifier les travaux.')}</NoAccess>
      ) : (
        <div className="p-5 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <CompanyBadge id={company} />
            <p className="text-sm font-semibold text-ink">{title}</p>
          </div>
          <p className="text-xs text-ink-mute -mt-2">{t(job?.work ?? quote!.workType)}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Début')}>
              <input type="date" className="form-input" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label={t('Nombre de jours')}>
              <input type="number" min={1} max={30} className="form-input tnum" value={days} onChange={(e) => setDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
            </Field>
          </div>
          {start && <p className="text-xs text-ink-mute -mt-2">{dayRange(startDay, days)}</p>}
          {API_MODE && (
            <Field label={t('Équipe')}>
              <input className="form-input" value={crew} placeholder={t('Ex. : Équipe P. Simard')} onChange={(e) => setCrew(e.target.value)} />
            </Field>
          )}
          <Field label={t('Météo')}>
            <input className="form-input" value={weather} placeholder={t('Ex. : Pluie 60 % jeudi — prévoir bâches')} onChange={(e) => setWeather(e.target.value)} />
          </Field>
          <Field label={t('Matériaux')}>
            <Select value={materials} onChange={setMaterials} options={MATERIAL_STATUSES.map((m) => ({ value: m, label: t(m) }))} />
          </Field>
          {/* Gutters: 100 % at the end of the work, no deposit to track. */}
          {jobHasDeposit({ quoteNo: job?.quoteNo ?? quote!.no, company }) && (
            <>
              <label className="flex items-center gap-2 text-sm text-ink-secondary">
                <input type="checkbox" checked={deposit} onChange={(e) => setDeposit(e.target.checked)} className="accent-[var(--color-primary)]" />
                {t('Dépôt reçu')}
              </label>
              {!deposit && <p className="text-xs text-tone-warn-ink -mt-2">{t('Le dépôt n’est pas encore reçu.')}</p>}
            </>
          )}
          <Field label={t('Notes de planification')}>
            <textarea rows={3} className="form-input h-auto py-2.5" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('Accès, stationnement, chien, code de porte…')} />
            <span className="text-xs text-ink-mute">{t('Imprimées sur le bon de travail.')}</span>
          </Field>
          {error && <Notice tone="critical">{error}</Notice>}
          <button className="btn btn-md btn-primary w-full" disabled={!start || busy} onClick={() => void save()}>
            <CalendarCheck2 className="w-4 h-4" />
            {t('Planifier')}
          </button>
        </div>
      )}
    </Drawer>
  )
}

/* ── Absences ──────────────────────────────────────────────────────────── */

const hhmm = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`
const fromHhmm = (s: string) => {
  const [h, m] = s.split(':').map(Number)
  return h + (m || 0) / 60
}

const absenceRepName = (a: Pick<Absence, 'repId'>) => repById(a.repId)?.name ?? a.repId

/** Create or edit an absence. `editing === 'new'` opens an empty form. */
export function AbsenceDrawer({ editing, onClose }: { editing: Absence | 'new' | null; onClose: () => void }) {
  if (!editing) return null
  return <AbsenceForm key={editing === 'new' ? 'new' : editing.id} editing={editing === 'new' ? undefined : editing} onClose={onClose} />
}

function AbsenceForm({ editing, onClose }: { editing?: Absence; onClose: () => void }) {
  const { user, can } = useAuth()
  const { scope } = useApp()
  const manager = can('jobs.schedule') || can('calendar.allReps')
  const repOptions = agendaReps().filter((r) => (manager ? r.company === 'all' || inScope(scope, r.company) || r.id === editing?.repId : r.id === user?.repId))
  const [repId, setRepId] = useState(editing?.repId ?? (repOptions.find((r) => r.id === user?.repId) ?? repOptions[0])?.id ?? '')
  // A new absence can cover several reps at once (one absence each); editing changes one.
  const multi = !editing && manager && repOptions.length > 1
  // QA #53: a manager's list starts with nobody ticked (the signed-in admin was ticked out of sight, then refused).
  const [repIds, setRepIds] = useState<string[]>([])
  const chosen = multi ? repIds : repId ? [repId] : []
  const allChosen = repOptions.length > 0 && repOptions.every((r) => repIds.includes(r.id))
  const toggleRep = (id: string) => setRepIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const [reason, setReason] = useState(editing?.reason ?? 'Congé')
  const [start, setStart] = useState(dayIso(editing?.day ?? TODAY_INDEX + 1))
  // QA #89: the field keeps what is typed (it used to snap back to 1 when cleared, so typing 2 gave 12).
  const [daysText, setDaysText] = useState(String(editing?.days ?? 1))
  const daysNum = /^\d+$/.test(daysText.trim()) ? Number(daysText.trim()) : NaN
  const daysError = !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 60 ? t('Entre 1 et 60 jours.') : ''
  const days = daysError ? 1 : daysNum
  const [partial, setPartial] = useState(editing?.start !== undefined)
  const [from, setFrom] = useState(hhmm(editing?.start ?? 8))
  const [to, setTo] = useState(hhmm(editing?.end ?? 12))
  const [note, setNote] = useState(editing?.note ?? '')
  const canEdit = !editing || manager || editing.repId === user?.repId

  const day = start ? dayFromIso(start) : TODAY_INDEX
  const len = partial ? 1 : days
  const affected = API_MODE ? [] : APPOINTMENTS.filter((a) => chosen.includes(a.repId) && a.type !== 'Non dispo' && a.day >= day && a.day < day + len && (!partial || (a.start < fromHhmm(to) && a.end > fromHhmm(from))))
  // #35 with the server: the clash check runs on the server over the whole absence, whatever weeks are loaded.
  const checkKey = JSON.stringify([chosen, day, len, partial && from, partial && to, editing?.id])
  const [clashes, setClashes] = useState<{ key: string; list: { repId: string; day: number; when: string; what: string | null }[] } | null>(null)
  useEffect(() => {
    if (!API_MODE || !chosen.length || !start || (partial && fromHhmm(to) <= fromHhmm(from))) return
    let live = true
    const timer = setTimeout(() => {
      absenceConflicts({ repIds: chosen, day, days: len, start: partial ? fromHhmm(from) : undefined, end: partial ? fromHhmm(to) : undefined, editingId: editing?.id }).then(
        (list) => live && setClashes({ key: checkKey, list: list.map(({ repId, conflict }) => ({ repId, ...conflictLabel(conflict) })) }),
        () => live && setClashes({ key: checkKey, list: [] }),
      )
    }, 350)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // checkKey sums up every input of the check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey])
  const serverClashes = API_MODE && clashes?.key === checkKey ? clashes.list : []

  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (busy || !chosen.length || (!partial && daysError)) return
    const base = { reason, day, days: len, start: partial ? fromHhmm(from) : undefined, end: partial ? fromHhmm(to) : undefined, note: note.trim() || undefined }
    let done = 0
    if (API_MODE) {
      // An absence is an appointment of type « unavailable » on the rep's agenda: one per rep.
      setBusy(true)
      try {
        for (const id of chosen) {
          await saveAbsence({ ...base, repId: id, editingId: editing?.id, scope })
          done++
        }
      } catch (e) {
        // Those saved stay; say which part failed.
        return toast(done ? t('{n} absences ajoutées, puis : {error}', { n: done, error: errorMessage(e) }) : errorMessage(e))
      } finally {
        setBusy(false)
      }
    } else if (editing) updateAbsence(editing.id, { ...base, repId })
    else for (const id of chosen) addAbsence({ ...base, repId: id })
    toast(
      editing
        ? t('Absence mise à jour')
        : chosen.length > 1
          ? t('{n} absences ajoutées', { n: chosen.length })
          : t('Absence ajoutée · {name}', { name: absenceRepName({ ...base, repId: chosen[0] }) }),
    )
    onClose()
  }
  const remove = async () => {
    if (!editing) return
    if (!(await confirmAction({ title: t('Supprimer cette absence?'), body: `${absenceRepName(editing)} · ${dayRange(editing.day, editing.days)}`, confirmLabel: t('Supprimer'), danger: true }))) return
    if (API_MODE) {
      try {
        await cancelAppointment(editing.id)
      } catch (e) {
        return toast(errorMessage(e))
      }
    } else removeAbsence(editing.id)
    toast(t('Absence supprimée'))
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Ban className="w-4 h-4" />
          {editing ? t('Absence') : t('Ajouter une absence')}
        </span>
      }
    >
      <div className="p-5 space-y-4">
        {multi ? (
          <Field label={t('Représentants')}>
            <div className="rounded-lg border border-hairline divide-y divide-hairline max-h-64 overflow-y-auto">
              <label className="flex items-center gap-2.5 px-3 py-2 text-sm font-semibold text-ink cursor-pointer hover:bg-sand/60">
                <input type="checkbox" checked={allChosen} onChange={() => setRepIds(allChosen ? [] : repOptions.map((r) => r.id))} className="accent-[var(--color-primary)]" />
                {t('Tous les représentants')}
                <span className="ml-auto text-xs font-normal text-ink-mute tnum">{t('{n} sélectionnés', { n: repIds.length })}</span>
              </label>
              {repOptions.map((r) => (
                <label key={r.id} className="flex items-center gap-2.5 px-3 py-2 text-sm text-ink-secondary cursor-pointer hover:bg-sand/60">
                  <input type="checkbox" checked={repIds.includes(r.id)} onChange={() => toggleRep(r.id)} className="accent-[var(--color-primary)]" />
                  <RepAvatar id={r.id} size="xs" />
                  <span className="truncate">{r.name}</span>
                </label>
              ))}
            </div>
          </Field>
        ) : (
          <Field label={t('Représentant')}>
            <Select value={repId} onChange={setRepId} disabled={!canEdit || repOptions.length < 2} options={repOptions.map((r) => ({ value: r.id, label: r.name, icon: <RepAvatar id={r.id} size="xs" /> }))} />
          </Field>
        )}
        <Field label={t('Motif')}>
          <Select value={reason} onChange={setReason} disabled={!canEdit} options={ABSENCE_REASONS.map((r) => ({ value: r, label: t(r) }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('Date')}>
            <input type="date" className="form-input" value={start} disabled={!canEdit} onChange={(e) => setStart(e.target.value)} />
          </Field>
          {!partial && (
            <Field label={t('Nombre de jours')}>
              <input type="number" inputMode="numeric" min={1} max={60} className={cn('form-input tnum', daysError && 'border-tone-critical')} value={daysText} disabled={!canEdit} aria-invalid={!!daysError} onChange={(e) => setDaysText(e.target.value)} />
              {daysError && <span className="text-xs text-tone-critical-ink mt-1 block">{daysError}</span>}
            </Field>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-secondary">
          <input type="checkbox" checked={partial} disabled={!canEdit} onChange={(e) => setPartial(e.target.checked)} className="accent-[var(--color-primary)]" />
          {t('Journée partielle')}
        </label>
        {partial && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('De')}>
              <input type="time" step={900} className="form-input" value={from} disabled={!canEdit} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('À')}>
              <input type="time" step={900} className="form-input" value={to} disabled={!canEdit} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        )}
        <Field label={t('Note')}>
          <input className="form-input" value={note} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} placeholder={t('Facultatif')} />
        </Field>
        <Notice tone="info">{t('Affiché comme « Non dispo » dans le calendrier : aucune réservation possible sans avertissement.')}</Notice>
        {serverClashes.length > 0 && (
          <Notice>
            {t('{n} rendez-vous déjà prévus pendant cette absence — à déplacer :', { n: serverClashes.length })}
            <ul className="list-disc pl-4 mt-1">
              {serverClashes.map((c, i) => (
                <li key={i}>
                  {shortDay(c.day)} {c.when} · {c.what ?? t('Occupé')}
                  {chosen.length > 1 && <> · {repById(c.repId)?.name ?? ''}</>}
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {affected.length > 0 && (
          <Notice>
            {t('{n} rendez-vous déjà prévus pendant cette absence — à déplacer :', { n: affected.length })}
            <ul className="list-disc pl-4 mt-1">
              {affected.map((a) => (
                <li key={a.id}>
                  {shortDay(a.day)} {formatHour(a.start)} · {a.city || t(a.title)}
                  {chosen.length > 1 && <> · {repById(a.repId)?.name ?? ''}</>}
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {partial && fromHhmm(to) <= fromHhmm(from) && <Notice tone="critical">{t('L’heure de fin doit être après l’heure de début.')}</Notice>}
        {canEdit && (
          <div className="flex gap-2">
            <button className="btn btn-md btn-primary flex-1" disabled={busy || !chosen.length || !start || (!partial && !!daysError) || (partial && fromHhmm(to) <= fromHhmm(from))} onClick={() => void save()}>
              <Ban className="w-4 h-4" />
              {t('Enregistrer')}
            </button>
            {editing && (can('delete') || canEdit) && (
              <button className="btn btn-md btn-ghost hover:text-tone-critical-ink" onClick={remove}>
                <Trash2 className="w-4 h-4" />
                {t('Supprimer')}
              </button>
            )}
          </div>
        )}
      </div>
    </Drawer>
  )
}

/* ── Panels under the calendar ─────────────────────────────────────────── */

export function UnscheduledPanel({ onPlan }: { onPlan: (target: ScheduleTarget) => void }) {
  useStore()
  const { scope } = useApp()
  const [all, setAll] = useState(false)
  // With the server: the signed quotes are read for this panel (a page; « Tout voir » reads the rest).
  const signed = useRemoteList('quotes', API_MODE ? { company: scope !== 'all' ? companyUuid(scope) : undefined, status: 'signed' } : null)
  useEffect(() => {
    if (all && signed.hasMore && !signed.busy) signed.loadMore()
  }, [all, signed.hasMore, signed.busy]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = unscheduledWork((c) => inScope(scope, c))
  const shown = all ? items : items.slice(0, 6)
  // API mode: a signed quote may have work days outside the loaded weeks; check the shown ones (once each).
  const shownQuoteIds = API_MODE ? shown.flatMap((i) => (i.quote ? [i.quote.id] : [])).join(',') : ''
  useEffect(() => {
    if (shownQuoteIds) ensureQuoteWorkDays(shownQuoteIds.split(','))
  }, [shownQuoteIds])
  const plan = (i: UnscheduledItem) => onPlan(i.job ? { job: i.job } : { quote: quoteById(i.quote!.id) })
  return (
    <Card title={t('À planifier')} icon={CalendarCheck2} pad={false} actions={<span className="text-xs text-ink-mute tnum">{signed.loading ? '…' : `${items.length}${signed.hasMore ? '+' : ''}`}</span>}>
      {signed.loading && items.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-mute">{t('Chargement…')}</p>
      ) : items.length === 0 ? (
        <Empty icon={CalendarCheck2} title={t('Tout est planifié')}>
          {t('Les soumissions signées apparaîtront ici pour être planifiées au calendrier.')}
        </Empty>
      ) : (
        <ul className="divide-y divide-hairline">
          {shown.map((i) => (
            <li key={i.key} className="px-4 py-3 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink truncate flex items-center gap-2">
                  <CompanyBadge id={i.company} />
                  <span className="truncate">
                    {i.client} · {i.quoteNo}
                  </span>
                </p>
                <p className="text-xs text-ink-mute truncate mt-0.5">
                  {i.city} · {t(i.work)} · <span className="tnum">{money(i.amount, false)}</span>
                  {i.quote && <> · {t('Signé')}</>}
                </p>
              </div>
              {i.quote && API_MODE && quoteWorkDaysPending(i.quote.id) ? (
                <button className="btn btn-xs btn-secondary shrink-0" disabled title={t('Vérification des jours de travaux…')}>
                  {t('Planifier')}
                </button>
              ) : (
                <button className="btn btn-xs btn-secondary shrink-0" onClick={() => plan(i)}>
                  {t('Planifier')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length > 6 && (
        <button className="w-full py-2.5 text-xs font-semibold text-primary-press border-t border-hairline hover:bg-sand/60" onClick={() => setAll((v) => !v)}>
          {all ? t('Voir moins') : t('Voir les {n} travaux', { n: items.length })}
        </button>
      )}
    </Card>
  )
}

/** Rep absences in the displayed range (Hélène's overview). */
export function AbsencesPanel({ from, to, repIds, onOpen, onAdd }: { from: number; to: number; repIds: string[]; onOpen: (a: Absence) => void; onAdd: () => void }) {
  useStore()
  const list = ABSENCES.filter((a) => a.day <= to && a.day + a.days - 1 >= from && repIds.includes(a.repId)).sort((a, b) => a.day - b.day)
  return (
    <Card
      title={t('Absences')}
      icon={Ban}
      pad={false}
      actions={
        <button className="btn btn-xs btn-quiet" onClick={onAdd}>
          {t('Ajouter')}
        </button>
      }
    >
      {list.length === 0 ? (
        <Empty icon={Ban} title={t('Aucune absence pour cette période')} />
      ) : (
        <ul className="divide-y divide-hairline">
          {list.map((a) => {
            return (
              <li key={a.id}>
                <button className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-sand/60" onClick={() => onOpen(a)}>
                  {repById(a.repId) ? <RepAvatar id={a.repId} /> : <span className="w-6 h-6 rounded-full bg-sand shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink truncate">{absenceRepName(a)}</p>
                    <p className="text-xs text-ink-mute truncate">
                      {t(a.reason)} · {dayRange(a.day, a.days)}
                      {a.start !== undefined && ` · ${formatHour(a.start)} – ${formatHour(a.end ?? a.start)}`}
                    </p>
                    {a.note && <p className="text-xs text-ink-mute truncate">{a.note}</p>}
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/* ── Gouttières work order ─────────────────────────────────────────────── */

/**
 * Quantities for the work order (no prices). For a job linked to a quote: the builder's quantities list
 * (`getDraft(q).costs`, the same list as the Quantités tab and the builder's Bon de travail,
 * computed live from the gutter form by `gutterLines()`). Jobs without a quote fall back to an estimate
 * parsed from the job description.
 */
function workOrderLines(job: JobRecord) {
  const q = quoteByNo(job.quoteNo)
  if (q) {
    // Same list as the builder's Quantités / Bon de travail: derived from the gutter form (+ tier, chosen
    // add-ons, the rep's overrides) by withGutterCosts() in data/quote-builder.ts.
    const costs = getDraft(q).costs
    if (costs.length) return costs.map((l) => ({ item: t(l.item), qty: l.qty, unit: t(l.unit) }))
  }
  if (job.company !== 'sg') return []
  const size = q?.gutterSize ?? 5
  const feet = Number(/(\d+)\s*pi/.exec(job.work)?.[1]) || Math.max(40, Math.round(job.amount / 22 / 5) * 5)
  const guard = /T-Rex|DoublePro|Pare-feuilles|5300/i.exec(job.work)?.[0]
  const cleaning = /Nettoyage/i.test(job.work)
  if (cleaning) return [{ item: t('Nettoyage des gouttières'), qty: feet, unit: t('pi lin.') }, { item: t('Vidange des descentes'), qty: Math.max(2, Math.round(feet / 35)), unit: t('unités') }]
  const lines = [
    { item: t('Gouttières aluminium {n} po sans joint', { n: size }), qty: feet, unit: t('pi lin.') },
    { item: t('Tuyaux de descente 2 × 3'), qty: Math.round(feet * 0.34), unit: t('pi lin.') },
    { item: t('Coudes A / B'), qty: Math.max(4, Math.round(feet / 12)), unit: t('unités') },
    { item: t('Bouchons et sorties'), qty: Math.max(2, Math.round(feet / 35)), unit: t('unités') },
    { item: t('Crochets vissés aux 24 po'), qty: Math.ceil(feet / 2), unit: t('unités') },
  ]
  if (guard) lines.push({ item: t('Protège-gouttières {model}', { model: job.work.split('·')[0].trim() }), qty: feet, unit: t('pi lin.') })
  return lines
}

/** API photo → the UI photo shape of the photo frame (drawing layer stored as `{ shapes }`). */
const apiPhoto = (p: ApiPhoto): QuotePhoto => {
  const d = p.annotation_data as { shapes?: Shape[] } | Shape[] | null
  const shapes = !d ? [] : Array.isArray(d) ? d : Array.isArray(d.shapes) ? d.shapes : []
  return { id: p.id, label: p.title ?? '', src: p.url ?? undefined, shapes, main: p.is_primary } as QuotePhoto
}

/** API mode: the job's quote from the server (cost lines, photos, site note) for the work order. */
function useWorkOrderQuote(quoteId: string | undefined) {
  const [state, setState] = useState<{ id?: string; quote?: ApiQuote; error?: string }>({})
  useEffect(() => {
    if (!quoteId) return
    let live = true
    api.getQuote(quoteId).then(
      (quote) => live && setState({ id: quoteId, quote }),
      (e) => live && setState({ id: quoteId, error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [quoteId])
  if (!quoteId) return { loading: false }
  return state.id === quoteId ? { loading: false, quote: state.quote, error: state.error } : { loading: true }
}

const qtyFormat = (q: string) => {
  const n = Number(q)
  return Number.isFinite(n) ? n.toLocaleString(locale(), { maximumFractionDigits: 3 }) : q
}

export function WorkOrderDrawer({ job, onClose }: { job: JobRecord | null; onClose: () => void }) {
  useStore()
  const remote = useWorkOrderQuote(API_MODE ? job?.quoteId : undefined)
  if (!job) return null
  const company = companyById(job.company)
  const quote = jobQuote(job)
  const client = quote ? clientById(quote.clientId) : undefined
  const rep = quote ? repById(quote.repId) : undefined
  // API mode: the quote's real cost lines (no demo draft, no estimate from the job description).
  const lines = API_MODE
    ? [...(remote.quote?.cost_lines ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((l) => ({ item: l.description, qty: qtyFormat(l.quantity), unit: l.unit ?? '' }))
    : workOrderLines(job)
  const draft = !API_MODE && quote ? getDraft(quoteById(quote.id)!) : undefined
  const siteNote = API_MODE ? remote.quote?.site_note?.trim() : draft?.workOrderNote ? t(draft.workOrderNote) : undefined
  const apiShots = API_MODE ? [...(remote.quote?.photos ?? [])].filter((p) => p.url).sort((a, b) => a.sort_order - b.sort_order).map(apiPhoto) : []
  return (
    <Drawer
      open
      onClose={onClose}
      width="max-w-3xl"
      title={
        <span className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4" />
          {t('Bon de travail')}
        </span>
      }
    >
      <style>{`@media print { body * { visibility: hidden !important; } #work-order, #work-order * { visibility: visible !important; } #work-order { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 24px; } .no-print { display: none !important; } }`}</style>
      <div className="no-print px-5 py-3 border-b border-hairline flex flex-wrap gap-2 items-center">
        <button className="btn btn-sm btn-primary" onClick={() => window.print()}>
          <Printer className="w-4 h-4" />
          {t('Imprimer / PDF')}
        </button>
      </div>
      <div id="work-order" className="p-5 sm:p-8 space-y-6 text-sm text-ink">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <p className="text-lg font-bold">{company.name}</p>
            <p className="text-xs text-ink-mute">
              {company.phone} · RBQ {company.rbq}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold">{t('Bon de travail')}</p>
            <p className="text-xs text-ink-mute tnum">
              BT-{job.quoteNo} · {t('Soumission {no}', { no: job.quoteNo })}
            </p>
          </div>
        </header>
        <section className="grid sm:grid-cols-2 gap-4">
          <div>
            <p className="label-caps mb-1">{t('Client')}</p>
            <p className="font-semibold">{client ? (client.company ?? fullName(client)) : job.client}</p>
            {client?.company && <p className="text-ink-secondary">{t('Contact sur place : {name}', { name: fullName(client) })}</p>}
            <p className="flex items-center gap-1.5 text-ink-secondary">
              <MapPin className="w-3.5 h-3.5 text-ink-mute" />
              {client ? `${client.no}, ${client.street}, ${client.city} ${client.postal}` : `${job.city}, QC`}
            </p>
            {client && (
              <p className="flex items-center gap-1.5 text-ink-secondary">
                <Phone className="w-3.5 h-3.5 text-ink-mute" />
                {[client.phone, client.mobile].filter(Boolean).join(' · ')}
              </p>
            )}
            {rep && <p className="text-xs text-ink-mute mt-1">{t('Estimateur : {name}', { name: rep.name })}</p>}
          </div>
          <div>
            <p className="label-caps mb-1">{t('Date des travaux')}</p>
            <p className="font-semibold flex items-center gap-1.5">
              <CalendarRange className="w-3.5 h-3.5 text-ink-mute" />
              {job.startDay !== undefined ? dayRange(job.startDay, job.days) : t('Date à confirmer')}
            </p>
          </div>
        </section>
        <section>
          <p className="label-caps mb-2">{t('Travaux')}</p>
          <p className="font-semibold mb-1">{t(job.work)}</p>
          {job.company === 'sg' && draft && <p className="font-semibold text-ink mb-2">{colourLine(draft.gutter, t)}</p>}
          {API_MODE && remote.error && <Notice tone="critical">{remote.error}</Notice>}
          {API_MODE && !remote.loading && !remote.error && lines.length === 0 && (
            <p className="text-ink-mute mb-2">{job.quoteId ? t('Aucune ligne de coûts sur cette soumission.') : t('Aucune soumission liée à ce travail.')}</p>
          )}
          <table className="w-full text-sm border border-hairline rounded-lg overflow-hidden">
            <thead className="bg-sand text-left">
              <tr>
                <th className="px-3 py-2 label-caps">{t('Article')}</th>
                <th className="px-3 py-2 label-caps text-right w-24">{t('Quantité')}</th>
                <th className="px-3 py-2 label-caps w-24">{t('Unité')}</th>
                <th className="px-3 py-2 label-caps w-16 text-center">✓</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {API_MODE && remote.loading && (
                <tr>
                  <td colSpan={4} className="px-3 py-2 text-ink-mute">
                    {t('Chargement…')}
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">{l.item}</td>
                  <td className="px-3 py-2 text-right tnum font-semibold">{l.qty}</td>
                  <td className="px-3 py-2 text-ink-mute">{l.unit}</td>
                  <td className="px-3 py-2 text-center">
                    <span className="inline-block w-4 h-4 border border-hairline-strong rounded-sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-ink-mute mt-1.5">{t('Aucun prix sur ce document. Quantités à valider sur place.')}</p>
        </section>
        <section className="grid sm:grid-cols-2 gap-4">
          <div>
            {/* No backend field for materials: in API mode only the device default would show. */}
            {!API_MODE && (
              <>
                <p className="label-caps mb-1">{t('Matériaux')}</p>
                <p className="flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-ink-mute" />
                  {t(job.materials)}
                </p>
              </>
            )}
            {job.weather && (
              <p className="flex items-center gap-1.5 mt-1">
                <CloudRain className="w-3.5 h-3.5 text-ink-mute" />
                {t(job.weather)}
              </p>
            )}
          </div>
          <div>
            <p className="label-caps mb-1">{t('Note pour le bon de travail')}</p>
            {/* Only the quote's work order note and the office's scheduling note: internal sales notes never go on the work order. */}
            <p className="whitespace-pre-line text-ink-secondary">{siteNote || t("Aucune note de l'estimateur pour ce chantier.")}</p>
            {job.notes && <p className="whitespace-pre-line text-ink-secondary mt-1.5">{t(job.notes)}</p>}
          </div>
        </section>
        <section>
          <p className="label-caps mb-2">{t('Photos annotées')}</p>
          {(() => {
            const shots = API_MODE ? apiShots : draft ? orderPhotos(draft.photos.filter((p) => p.annotated || p.src)) : []
            return shots.length ? (
              <div className="grid grid-cols-3 gap-3">
                {shots.slice(0, 6).map((p) => (
                  <figure key={p.id}>
                    <div className="relative aspect-[4/3] rounded-lg overflow-hidden bg-stone">
                      <AnnotatedPhoto photo={p} />
                    </div>
                    <figcaption className="text-2xs text-ink-mute mt-0.5 truncate">
                      {t(p.label)}
                      {p.main ? ` · ${t('Photo principale')}` : ''}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="aspect-[4/3] rounded-lg border border-dashed border-hairline-strong bg-sand/50 flex flex-col items-center justify-center gap-1 text-xs text-ink-mute">
                    <ImageIcon className="w-5 h-5" />
                    {t('Photo {n}', { n })}
                  </div>
                ))}
              </div>
            )
          })()}
        </section>
        <section className="grid sm:grid-cols-2 gap-6 pt-6">
          <div className="border-t border-ink pt-1.5 text-xs text-ink-mute">{t('Travaux complétés — signature')}</div>
          <div className="border-t border-ink pt-1.5 text-xs text-ink-mute">{t('Date')}</div>
        </section>
      </div>
    </Drawer>
  )
}
