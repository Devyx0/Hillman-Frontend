import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BadgeCheck, Ban, Bot, CalendarCheck, CalendarClock, CalendarPlus, Check, CircleDot, ExternalLink, FilePenLine, FileText, Flame, History, House, Inbox, LoaderCircle, Mail, MapPin, MessageSquare, Pencil, Phone, PhoneCall, Plus, Sparkles, SearchX, Settings2, StickyNote, Tag, Trash2, UserRound, Wallet, Wrench } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useAccess } from '../auth/access'
import { NoAccessPage } from '../auth/guards'
import { ComposeDrawer, type MessageCtx, type MessageKind, smsContact } from '../components/messaging'
import { ApiContactThread } from '../components/api-thread'
import { InfoGroups, Notes, RecordHeader, RecordLayout, ThreadPanel, Timeline, type TimelineItem } from '../components/record'
import { ComingSoon, Notice, confirmAction } from '../components/states'
import { CompanyBadge, Drawer, Empty, Field, Page, RepAvatar, Tabs } from '../components/ui'
import { DEFAULT_LEAD_REP, LEAD_LOST, LEAD_PROFILES, LEAD_STAGES, LEAD_STATUS, channelStyle, isCustomStageKey, leadById, leadStage, threadForLead } from '../data/leads'
import { leadStageStyle, stageStyleFor, useCustomStages } from '../data/lead-stages'
import { ME, REPS, clientById, clientLang, companyById, fullName, repById } from '../data/mock'
import { addAppointment, quoteById, updateLead, useStore } from '../data/store'
import { getLang, locale, t, tIn } from '../i18n'
import { AGENDA_TZ, TODAY_DAY, agendaClock, agendaNowHour, dayDate, dayFromIso, dayIso, holidayOn } from '../data/calendar'
import { openCreate } from '../lib/create'
import { toast } from '../lib/toast'
import { cn } from '../lib/utils'
import { leadStageKey } from '../data/status-style'
import { API_MODE } from '../api/config'
import { ApiNotes } from '../components/ApiNotes'
import * as api from '../api/endpoints'
import { errorMessage } from '../api/http'
import { formatPhone, isValidPhone } from '../api/mappers'
import type { ApiAppointment, ApiLeadDetail } from '../api/types'
import { deleteLead, updateLead as apiUpdateLead, type LeadPatch } from '../data/actions'
import { agoLabel, cacheLead, roleIn } from '../data/api-sync'
import { ScheduleConflictError, conflictLabel, saveVisit } from '../data/agenda-api'
import { companyReps } from '../data/reps'
import { activeSources } from '../data/settings'
import { Dropdown } from '../components/dropdown'
import { MenuButton, type MenuItem } from '../components/menu'
import { STATUS_FR, toNum } from '../api/mappers'
import { money } from '../lib/utils'

/** Bookable estimate slots (mockup: `T3`). */
const SLOTS = [
  { day: 'Mer. 21 oct.', times: ['13 h 30', '15 h 00'] },
  { day: 'Jeu. 22 oct.', times: ['11 h 00', '14 h 00'] },
  { day: 'Ven. 23 oct.', times: ['8 h 30', '10 h 00', '13 h 00'] },
]

/** Slot day label → agenda day index (Mon 19 oct. = 1) and "13 h 30" → 13.5. */
const SLOT_DAY: Record<string, number> = { 'Mer. 21 oct.': 3, 'Jeu. 22 oct.': 4, 'Ven. 23 oct.': 5 }
const slotHour = (time: string) => {
  const [h, m] = time.split(' h ').map(Number)
  return h + (m || 0) / 60
}

/** With the backend: the next three working days from today (today only for the times still ahead). */
const SLOT_TIMES = ['8 h 30', '10 h 00', '13 h 30', '15 h 00']

/** Times offered in the booking panel's time picker: every half hour, 7:00 to 18:30. */
const BOOK_HOURS = Array.from({ length: 24 }, (_, i) => 7 + i / 2)
const hourLabel = (h: number) => {
  const min = Math.round((h % 1) * 60)
  return getLang() === 'en'
    ? new Date(2000, 0, 1, Math.floor(h), min).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
    : `${Math.floor(h)} h ${String(min).padStart(2, '0')}`
}
function upcomingSlots(): { day: string; index: number; times: string[] }[] {
  const now = new Date()
  const nowHour = now.getHours() + now.getMinutes() / 60
  const out: { day: string; index: number; times: string[] }[] = []
  for (let offset = 0; out.length < 3 && offset < 14; offset++) {
    const index = TODAY_DAY + offset
    const date = dayDate(index)
    if (date.getDay() === 0 || date.getDay() === 6 || holidayOn(dayIso(index))) continue
    const times = offset === 0 ? SLOT_TIMES.filter((x) => slotHour(x) > nowHour + 1) : SLOT_TIMES
    if (!times.length) continue
    const label = date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })
    out.push({ day: label.charAt(0).toUpperCase() + label.slice(1), index, times })
  }
  return out
}

type Tab = 'conversation' | 'activite' | 'notes'

/** « Jeu. 22 oct. · 9 h 00 » (« Thu, Oct 22 · 9:00 a.m. ») for an appointment's start, at the agenda's time zone. */
function visitParts(iso: string, lang: 'fr' | 'en' = getLang()) {
  const d = new Date(iso)
  const day = d.toLocaleDateString(lang === 'en' ? 'en-CA' : 'fr-CA', { timeZone: AGENDA_TZ, weekday: 'short', day: 'numeric', month: 'short' })
  const c = agendaClock(d)
  const time = lang === 'en' ? d.toLocaleTimeString('en-CA', { timeZone: AGENDA_TZ, hour: 'numeric', minute: '2-digit' }) : `${c.h} h ${String(c.min).padStart(2, '0')}`
  return { day: `${day.charAt(0).toUpperCase()}${day.slice(1)}`, time }
}
function visitLabel(iso: string, lang: 'fr' | 'en' = getLang()) {
  const p = visitParts(iso, lang)
  return `${p.day} · ${p.time}`
}

/** Visit types shown on a lead (absences and work days are not). */
const VISIT_FR: Partial<Record<ApiAppointment['type'], string>> = { estimation: 'Estimation', inspection: 'Inspection', signature: 'Signature', client_revisit: 'Revoir le client' }

/** Lead record (mockup: `z3`). */
export default function LeadDetail() {
  useStore()
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { can, user } = useAuth()
  const access = useAccess()
  const [tab, setTab] = useState<Tab>('conversation')
  const [booking, setBooking] = useState(false)
  // Demo: the fixed slots of the mockup week; with the backend: the real coming days (recomputed when opened).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed each time the drawer opens
  const slots = useMemo(() => (API_MODE ? upcomingSlots() : SLOTS.map((x) => ({ ...x, index: SLOT_DAY[x.day] ?? 3 }))), [booking])
  const [slot, setSlot] = useState<string | null>(null)
  // API mode booking panel (QA #4–6): representative, any date and time, the error shown in the panel.
  const [bookRep, setBookRep] = useState('')
  const [bookDate, setBookDate] = useState('')
  const [bookHour, setBookHour] = useState<number | null>(null)
  const [bookError, setBookError] = useState<string | null>(null)
  const [bookBusy, setBookBusy] = useState(false)
  const found = leadById(id)
  // API mode: the lead as stored, with its client and the quotes created from it.
  const [detail, setDetail] = useState<ApiLeadDetail | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(API_MODE ? 'loading' : 'ready')
  const [editing, setEditing] = useState(false)
  const [compose, setCompose] = useState<MessageKind | null>(null)
  // API mode: the lead's visits (GET /appointments?lead=), for the booked estimate and the activity.
  const [visits, setVisits] = useState<ApiAppointment[] | null>(null)
  const [visitsKey, setVisitsKey] = useState(0)
  useEffect(() => {
    if (!API_MODE || !id) return
    let live = true
    api.listAppointments({ lead: id }).then(
      (list) => live && setVisits(list.filter((a) => VISIT_FR[a.type]).sort((a, b) => a.starts_at.localeCompare(b.starts_at))),
      (e) => console.warn('Loading the lead appointments failed', e),
    )
    return () => {
      live = false
    }
  }, [id, visitsKey])
  useEffect(() => {
    if (!API_MODE || !id) return
    let live = true
    setLoadState('loading')
    api.getLead(id).then(
      (d) => {
        if (!live) return
        cacheLead(d)
        setDetail(d)
        setLoadState('ready')
      },
      () => live && setLoadState('error'),
    )
    return () => {
      live = false
    }
  }, [id])
  // Rebuild the synthesized conversation only when the lead's identity or status changes.
  const thread = useMemo(() => (found ? threadForLead(found) : null), [found, found?.status]) // eslint-disable-line react-hooks/exhaustive-deps
  // With the server: the stages the company added (Paramètres → Statuts), offered in the « Étape » menu.
  const addedStages = useCustomStages(API_MODE ? found?.company : undefined)

  if (API_MODE && loadState === 'loading' && !found)
    return (
      <Page>
        <div className="flex justify-center py-12 text-ink-mute">
          <LoaderCircle className="w-5 h-5 animate-spin" />
        </div>
      </Page>
    )
  if (!found || !thread)
    return (
      <Page>
        <Empty icon={SearchX} title={t('Lead introuvable')}>
          {t('Ce lead a peut-être été supprimé ou fusionné.')}
        </Empty>
        <div className="flex justify-center">
          <Link to="/leads" className="btn btn-sm btn-secondary">
            {t('Retour aux leads')}
          </Link>
        </div>
      </Page>
    )
  // Another rep's lead opened by URL.
  if (!access.lead(found)) return <NoAccessPage>{t("Ce lead est assigné à un autre représentant.")}</NoAccessPage>
  const lead = found

  const profile = LEAD_PROFILES[lead.id]
  // API mode: an unassigned lead (« Leads à qualifier ») has no responsable yet.
  const rep = repById(lead.repId ?? (API_MODE ? undefined : DEFAULT_LEAD_REP[lead.company])) ?? { id: '', name: t('Non assigné'), first: '', phone: '', company: lead.company, role: '', color: 'sand', territory: '' }
  const company = companyById(lead.company)
  const stage = leadStage(lead)
  const channel = channelStyle(lead.channel)
  const quote = quoteById(API_MODE ? detail?.quotes[0]?.id : lead.quoteId)
  const client = clientById(API_MODE ? (detail?.client?.id ?? lead.clientId) : lead.clientId)
  // Drafts go out in the client's language once the lead is linked to a client; French otherwise.
  const lang = clientLang(client)
  const ctx: MessageCtx = { name: lead.name, first: lead.name.split(' ')[0], company: company.name, rep: rep.first, lang, contact: smsContact({ leadId: lead.id }) }
  const aiLead = !!profile // seeded mockup leads carry the AI-agent demo
  // The coming visit: from the agenda (API mode), or the slot booked on this device (demo).
  const nextVisit = API_MODE ? (visits ?? []).find((a) => new Date(a.ends_at).getTime() > Date.now()) : undefined
  const booked = API_MODE ? (nextVisit ? visitLabel(nextVisit.starts_at) : undefined) : lead.booked && t(lead.booked)
  const bookedKind = nextVisit ? t(VISIT_FR[nextVisit.type] ?? 'Estimation') : t('Estimation')
  const bookedRep = API_MODE ? (nextVisit?.rep?.first_name ?? '') : rep.first
  const reminderDate = API_MODE ? (nextVisit ? visitLabel(nextVisit.starts_at, lang) : undefined) : lead.booked && tIn(lang, lead.booked)
  /** API mode: the quote made from the lead (its date stands for the conversion: the lead has no timestamp for it). */
  const firstQuote = API_MODE ? [...(detail?.quotes ?? [])].sort((a, b) => a.quote_date.localeCompare(b.quote_date))[0] : undefined

  const activity: TimelineItem[] = [
    { icon: channel.icon, title: t('Demande reçue · {channel}', { channel: t(lead.channel) }), at: t(lead.ago) },
    ...(aiLead
      ? [
          {
            icon: Bot,
            title: (
              <>
                {t("Réponse de l'agent IA")} <ComingSoon />
              </>
            ),
            at: t(lead.ago),
            meta: t('en 38 s'),
          },
        ]
      : []),
    ...(API_MODE
      ? // Each visit booked on the lead, when it was booked (cancelled ones are not listed by the server).
        (visits ?? []).map((a) => ({
          icon: CalendarCheck,
          title: a.type === 'estimation' ? t('Estimation réservée') : t('{type} réservée', { type: t(VISIT_FR[a.type] ?? 'Estimation') }),
          at: agoLabel(a.created_at),
          meta: [visitLabel(a.starts_at), a.rep?.first_name].filter(Boolean).join(' · '),
          tone: 'primary' as const,
        }))
      : lead.booked
        ? [{ icon: CalendarCheck, title: t('Estimation réservée'), at: t(lead.ago), meta: `${t(lead.booked)} · ${rep.first}`, tone: 'primary' as const }]
        : []),
    // Demo only: the lead has no assignment or conversion timestamp on the server.
    ...(API_MODE ? [] : [{ icon: UserRound, title: t('Assigné à {name}', { name: rep.name }), at: t(lead.ago) }]),
    ...(API_MODE
      ? firstQuote
        ? [{ icon: FilePenLine, title: t('Converti en soumission {no}', { no: firstQuote.display_number }), at: new Date(`${firstQuote.quote_date}T12:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }), tone: 'primary' as const }]
        : []
      : quote
        ? [{ icon: FilePenLine, title: t('Converti en soumission {no}', { no: quote.no }), at: t("Aujourd'hui"), tone: 'primary' as const }]
        : []),
  ]

  /** API mode: save on the server, then show the result (or the server's refusal). */
  const saveApi = async (patch: LeadPatch, message: string) => {
    try {
      await apiUpdateLead(lead.id, patch)
      toast(message)
      return true
    } catch (e) {
      toast(errorMessage(e))
      return false
    }
  }

  /** A stage the company added (by key). */
  const setAddedStage = (key: string, label: string) => void saveApi({ stageKey: key }, t('Étape : {stage}', { stage: label }))

  const setStatus = (status: string, message?: string) => {
    if (API_MODE) {
      void saveApi({ status }, message ?? t('Étape : {stage}', { stage: t(status) }))
      return
    }
    updateLead(lead.id, { status })
    toast(message ?? t('Étape : {stage}', { stage: t(status) }))
  }

  const setRep = (repId: string, name: string) => {
    if (API_MODE) void saveApi({ repId }, repId ? t('Assigné à {name}', { name }) : t('Lead non assigné'))
    else {
      updateLead(lead.id, { repId })
      toast(t('Assigné à {name}', { name }))
    }
  }

  const removeLead = async () => {
    if (!(await confirmAction({ title: t('Supprimer ce lead?'), body: t('Le lead sera retiré de la liste. Les soumissions créées à partir de lui sont conservées.'), confirmLabel: t('Supprimer'), danger: true }))) return
    try {
      await deleteLead(lead.id)
      toast(t('Lead supprimé'))
      navigate('/leads')
    } catch (e) {
      toast(errorMessage(e))
    }
  }

  /** Converts the lead: the quote flow finds or creates the client (duplicate check) and links the quote. */
  const createQuote = () => {
    if (quote) {
      navigate(`/soumissions/${quote.id}`)
      return
    }
    openCreate('quote', { leadId: lead.id, company: lead.company, clientId: lead.clientId, name: lead.name, phone: lead.phone, email: lead.email, city: lead.city, source: lead.channel })
  }

  /** "Ajouter" a visit: with a quote, the agenda opens prefilled from it (same as the quote screen). */
  const addVisit = () => {
    if (quote) navigate(`/agenda?nouveau=${quote.id}`)
    else if (API_MODE) openBooking()
    else setBooking(true)
  }

  const book = (key: string) => {
    const [day, time] = key.split(' · ')
    const start = slotHour(time)
    const dayIndex = SLOT_DAY[day] ?? 3
    addAppointment({ repId: rep.id || ME.id, day: dayIndex, start, end: start + 1, title: profile?.work ?? 'Estimation', city: lead.city, type: 'Estimation', clientId: lead.clientId, leadId: lead.id, quoteNo: quote?.no })
    updateLead(lead.id, { status: 'RDV réservé', booked: key })
    toast(`${t('Estimation réservée')} · ${t(key)}`)
  }

  /**
   * API mode: POST /appointments on the lead for the chosen representative, day and time. The server moves a new /
   * contacted / qualified lead to « RDV réservé »; saveVisit re-reads the lead. Resolves true once booked; a refusal
   * (no representative, past time…) is shown in the panel, which stays open.
   */
  const bookVisit = async (): Promise<boolean> => {
    setBookError(null)
    if (!bookRep) return setBookError(t('Choisissez le représentant.')), false
    if (!bookDate || bookHour === null) return setBookError(t('Choisissez la date et l’heure.')), false
    const holiday = holidayOn(bookDate)
    if (holiday) return setBookError(t('Le {date} est un jour férié ({name}).', { date: bookDate, name: t(holiday) })), false
    const dayIndex = dayFromIso(bookDate)
    if (dayIndex < TODAY_DAY || (dayIndex === TODAY_DAY && bookHour <= agendaNowHour())) return setBookError(t('Cette heure est déjà passée.')), false
    const visit = (force: boolean) => saveVisit({ repId: bookRep, day: dayIndex, start: bookHour, end: bookHour + 1, type: 'Estimation', quoteId: quote?.id, clientId: lead.clientId, leadId: lead.id, force })
    setBookBusy(true)
    try {
      await visit(false).catch(async (e) => {
        if (!(e instanceof ScheduleConflictError)) throw e
        const busy = e.conflicts.map(conflictLabel).map((c) => `${c.when} · ${c.what ?? t('Occupé')}`).join('\n')
        const ok = await confirmAction({ title: t('Le représentant est déjà occupé'), body: busy, confirmLabel: t('Réserver quand même') })
        if (!ok) throw null
        return visit(true)
      })
      setVisitsKey((k) => k + 1)
      toast(`${t('Estimation réservée')} · ${visitLabel(new Date(`${bookDate}T12:00:00`).toISOString()).split(' · ')[0]} · ${hourLabel(bookHour)}`)
      return true
    } catch (e) {
      if (e !== null) setBookError(errorMessage(e))
      return false
    } finally {
      setBookBusy(false)
    }
  }
  const openBooking = () => {
    // Defaults: the lead's owner, the first free working day.
    setBookRep(rep.id)
    setBookDate(slots[0] ? dayIso(slots[0].index) : dayIso(TODAY_DAY + 1))
    setBookHour(null)
    setBookError(null)
    setBooking(true)
  }
  /** Times of the chosen day: past ones are not offered today. */
  const bookTimes = BOOK_HOURS.filter((h) => !bookDate || dayFromIso(bookDate) !== TODAY_DAY || h > agendaNowHour())

  const aiSummary = (detail?.ai_summary ?? lead.aiSummary ?? '').trim()
  const address = profile ? t(profile.address) : [lead.address, lead.city].filter(Boolean).join(', ')
  const ownerChoices = API_MODE ? companyReps(lead.company) : REPS.filter((r) => r.company === lead.company)
  /** Quotes made from this lead: every one the server lists (API), or the demo's single link. */
  const leadQuotes: { id: string; no: string; status: string; total?: number; date?: string }[] = API_MODE
    ? (detail?.quotes ?? []).map((q) => ({ id: q.id, no: q.display_number, status: STATUS_FR[q.status] ?? q.status, total: toNum(q.total_amount), date: q.quote_date }))
    : quote
      ? [{ id: quote.id, no: quote.no, status: quote.status, total: quote.total, date: quote.date }]
      : []
  /** A new quote from this lead (the quote flow converts it, or adds another quote once converted). */
  const openNewQuote = () =>
    openCreate('quote', { leadId: quote ? undefined : lead.id, company: lead.company, clientId: client?.id ?? lead.clientId, name: lead.name, phone: lead.phone, email: lead.email, city: lead.city, source: lead.channel })
  const markLost = async () => {
    if (await confirmAction({ title: t('Marquer ce lead non qualifié?'), body: t('Il sort de la liste de suivi. Vous pourrez le réactiver.'), confirmLabel: t('Marquer non qualifié') })) setStatus(LEAD_LOST, t('Marqué non qualifié'))
  }
  const actionItems: MenuItem[] = [
    ...(lead.phone ? [{ label: t('Appeler'), icon: Phone, hint: formatPhone(lead.phone), onSelect: () => void (window.location.href = telHref(lead.phone)) }] : []),
    // E-mail opens the user's own mail app (free, outside the app); texting is in the Conversation tab.
    { label: t('Courriel'), icon: Mail, hint: lead.email || t('Aucun courriel'), disabled: !lead.email, onSelect: () => void (window.location.href = `mailto:${lead.email}`) },
    // Booking an estimate (or another visit once quoted) and the booked visit's reminder.
    ...(stage >= 0
      ? [
          {
            label: quote ? t('Ajouter une visite') : booked ? t('Réserver une autre estimation') : t('Réserver une estimation'),
            icon: quote ? CalendarPlus : CalendarCheck,
            hint: booked ? `${bookedKind} · ${booked}` : undefined,
            divider: true,
            onSelect: () => addVisit(),
          },
        ]
      : []),
    ...(booked ? [{ label: t('Envoyer le rappel'), icon: CalendarClock, onSelect: () => setCompose('reminder') }] : []),
    ...(client && access.client(client) ? [{ label: t('Fiche client : {name}', { name: fullName(client) }), icon: UserRound, divider: !booked && stage < 0, onSelect: () => navigate(`/clients/${client.id}`) }] : []),
    ...(API_MODE ? [{ label: t('Modifier'), icon: Pencil, divider: true, onSelect: () => setEditing(true) }] : []),
    ...(API_MODE && can('delete') && roleIn(lead.company) === 'admin' ? [{ label: t('Supprimer le lead'), icon: Trash2, danger: true, divider: !API_MODE, onSelect: () => void removeLead() }] : []),
  ]

  /** A stage picked in the « Étape » menu: booking and quote stages run their flow; « Non qualifié » asks first. */
  const pickStage = (i: number) => {
    if (i === stage && !onCustom) return
    if (i < 0) return void markLost()
    if (i === 4) return createQuote()
    if (i === 3 && !booked) return addVisit()
    setStatus(LEAD_STATUS[i], stage < 0 ? t('Lead réactivé · {stage}', { stage: t(LEAD_STAGES[i]) }) : t('Étape : {stage}', { stage: t(LEAD_STAGES[i]) }))
  }
  const STAGE_ICONS = [Sparkles, PhoneCall, BadgeCheck, CalendarCheck, FileText]
  const STAGE_HINTS = ['Demande reçue, pas encore contacté', 'Premier contact fait', 'Projet et budget confirmés', 'Estimation au calendrier', 'Une soumission est créée']
  const stageDot = stage < 0 ? 'bg-tone-neutral' : stage === 8 ? 'bg-tone-critical' : stage === 0 || stage === 6 ? 'bg-tone-warn' : stage === 3 || stage === 7 ? 'bg-tone-good' : 'bg-primary'
  // From « Soumission créée » on, the stage follows the lead's quotes (set by the server).
  const converted = stage >= 4
  // With the server: the company's name and colour; a stage it added has its own.
  const { name: stageName, color: stageColor } = leadStageStyle(lead)
  const onCustom = isCustomStageKey(lead.stageKey)
  const builtInName = (i: number) => stageStyleFor(lead.company, leadStageKey(i)).name
  const addedItems: MenuItem[] = addedStages.map((s) => ({
    label: s.label,
    icon: CircleDot,
    hint: t('Étape de la compagnie'),
    active: lead.stageKey === s.key,
    disabled: converted,
    end: lead.stageKey === s.key ? <Check className="w-4 h-4 text-primary-press" /> : undefined,
    onSelect: () => (lead.stageKey === s.key ? undefined : setAddedStage(s.key, s.label)),
  }))
  const stageItems: MenuItem[] = [
    ...LEAD_STAGES.flatMap((s, i): MenuItem[] => [
      ...(i === 3 ? addedItems : []),
      {
        label: i === 4 ? (converted ? stageName : t(s)) : builtInName(i),
        icon: STAGE_ICONS[i],
        hint: i === 3 && !booked && stage !== 3 ? t('Ouvre la réservation') : i === 4 && !converted ? t('Crée la soumission') : i === 4 ? t('Suit les soumissions du lead') : t(STAGE_HINTS[i]),
        active: i === Math.min(stage, 4) && !onCustom,
        // Converted: the quote now carries the status; only its link stays.
        disabled: converted && i !== 4,
        end: i === Math.min(stage, 4) && !onCustom ? <Check className="w-4 h-4 text-primary-press" /> : undefined,
        onSelect: () => (converted && i === 4 ? createQuote() : pickStage(i)),
      },
    ]),
    {
      label: stageStyleFor(lead.company, 'Non qualifié').name,
      icon: Ban,
      hint: stage < 0 ? t('Hors du suivi') : t('Sort le lead de la liste de suivi'),
      active: stage < 0,
      disabled: converted,
      divider: true,
      end: stage < 0 ? <Check className="w-4 h-4 text-primary-press" /> : undefined,
      onSelect: () => pickStage(-1),
    },
  ]

  return (
    <Page>
      <RecordHeader
        back={{ to: '/leads', label: t('Leads') }}
        name={lead.name}
        chips={
          <>
            <CompanyBadge id={lead.company} />
            {profile && <span className="text-xs text-ink-mute">{t(profile.type)}</span>}
          </>
        }
        actions={
          <>
            {/* The lead's stage: a menu instead of the old progress bar. */}
            <MenuButton
              label={
                <span className="inline-flex items-center gap-2">
                  <span className={cn('w-2 h-2 rounded-full', !stageColor && stageDot)} style={stageColor ? { backgroundColor: stageColor } : undefined} />
                  <span className="text-ink-mute font-normal">{t('Étape')}</span>
                  {stageName}
                </span>
              }
              width="w-80"
              header={<p className="label-caps px-3 pt-1.5 pb-1">{t('Étape du lead')}</p>}
              items={stageItems}
            />
            {/* The lead's quotes (drafts and sent), and creating one. */}
            <MenuButton
              label={t('Soumissions')}
              icon={FileText}
              badge={leadQuotes.length}
              variant={leadQuotes.length ? 'secondary' : 'primary'}
              width="w-72"
              header={<p className="label-caps px-3 pt-1.5 pb-1">{leadQuotes.length ? t('Soumissions de ce lead') : t('Aucune soumission pour ce lead')}</p>}
              items={[
                ...leadQuotes.map(
                  (q): MenuItem => ({
                    label: <span className="tnum">{q.no}</span>,
                    icon: FileText,
                    hint: [t(q.status), q.total !== undefined ? money(q.total, false) : '', q.date].filter(Boolean).join(' · '),
                    end: <ExternalLink className="w-3.5 h-3.5 text-ink-faint" />,
                    onSelect: () => navigate(`/soumissions/${q.id}`),
                  }),
                ),
                ...(leadQuotes.length && !API_MODE ? [] : [{ label: t('Nouvelle soumission'), icon: Plus, onSelect: () => openNewQuote() } as MenuItem]),
              ]}
            />
            <MenuButton label={t('Actions')} icon={Settings2} items={actionItems} />
            <ComposeDrawer kind={compose} ctx={compose === 'reminder' && reminderDate ? { ...ctx, date: reminderDate, ...(API_MODE && nextVisit ? visitParts(nextVisit.starts_at, lang) : {}) } : ctx} onClose={() => setCompose(null)} />
          </>
        }
      />
      {/* QA #85: a rep also sees the leads they created (the server's rule); say why when it is assigned to someone else. */}
      {!can('leads.viewAll') && lead.createdBy && lead.createdBy === user?.repId && lead.repId && lead.repId !== user?.repId && (
        <Notice tone="info" className="mb-4">{t('Vous voyez ce lead parce que vous l’avez créé. Il est assigné à {name}.', { name: repById(lead.repId)?.name ?? t('un autre représentant') })}</Notice>
      )}

      <RecordLayout
        fit={tab === 'conversation' || tab === 'activite' || tab === 'notes'}
        left={
          <InfoGroups
            collapse={t('Informations client')}
            groups={[
              {
                title: t('Coordonnées'),
                rows: [
                  {
                    icon: UserRound,
                    label: t('Responsable'),
                    value: can('leads.assign') ? (
                      <span className="flex items-center gap-2 mt-0.5">
                        {lead.repId && repById(lead.repId) && <RepAvatar id={lead.repId} size="md" />}
                        <Dropdown className="form-input h-8 text-sm min-w-0 flex-1" value={lead.repId ?? ''} onChange={(e) => {
                          const id = e.target.value
                          setRep(id, repById(id)?.name ?? '')
                        }} aria-label={t('Responsable')}>
                          {(API_MODE || !lead.repId) && <option value="">{t('Non assigné')}</option>}
                          {ownerChoices.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </Dropdown>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <RepAvatar id={rep.id} size="xs" />
                        {rep.name}
                      </span>
                    ),
                  },
                  {
                    icon: Phone,
                    label: t('Téléphone'),
                    value: lead.phone ? (
                      <a href={telHref(lead.phone)} className="text-primary-press hover:underline tnum">
                        {lead.phone}
                      </a>
                    ) : (
                      '—'
                    ),
                    copy: lead.phone || undefined,
                  },
                  ...(lead.email
                    ? [
                        {
                          icon: Mail,
                          label: t('Courriel'),
                          value: (
                            <a href={`mailto:${lead.email}`} className="block truncate text-primary-press hover:underline" title={lead.email}>
                              {lead.email}
                            </a>
                          ),
                          copy: lead.email,
                        },
                      ]
                    : []),
                  {
                    icon: MapPin,
                    label: t('Adresse'),
                    value: address ? (
                      <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="text-primary-press hover:underline">
                        {address}
                      </a>
                    ) : (
                      '—'
                    ),
                    copy: address || undefined,
                  },
                ],
              },
              {
                title: t('Demande'),
                rows: [
                  ...(booked ? [{ icon: CalendarCheck, label: bookedKind, value: `${booked}${bookedRep ? ` · ${bookedRep}` : ''}` }] : []),
                  { icon: Wrench, label: t('Travaux'), value: profile ? t(profile.work) : lead.message || '—' },
                  // API mode: the lead's AI summary (GET /leads/:id); the qualification fields have no API.
                  ...(API_MODE
                    ? aiSummary
                      ? [{ icon: Sparkles, label: t('Résumé IA'), value: <span className="whitespace-pre-line">{aiSummary}</span> }]
                      : []
                    : [
                        { icon: Flame, label: t('Urgence'), value: profile ? t(profile.urgency) : '—' },
                        { icon: Wallet, label: t('Budget'), value: profile ? t(profile.budget) : '—' },
                        { icon: CalendarClock, label: t('Échéance'), value: profile ? t(profile.timeline) : '—' },
                        { icon: House, label: t('Propriété'), value: profile ? t(profile.property) : '—' },
                      ]),
                ],
              },
              {
                title: t('Détails'),
                rows: [
                  {
                    icon: Inbox,
                    label: t('Source'),
                    value: (
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cn('w-5 h-5 rounded flex items-center justify-center', channel.tone)}>
                          <channel.icon className="w-3 h-3" />
                        </span>
                        {t(lead.channel)}
                      </span>
                    ),
                  },
                  ...(API_MODE
                    ? []
                    : [
                        {
                          icon: Tag,
                          label: t('Étiquettes'),
                          value: (
                            <span className="flex flex-wrap gap-1 pt-0.5">
                              {(profile?.tags ?? []).map((tag) => (
                                <span key={tag} className="badge bg-sand text-ink-secondary">
                                  {t(tag)}
                                </span>
                              ))}
                            </span>
                          ),
                        },
                      ]),
                ],
              },
            ]}
          />
        }
        center={
          <>
            <Tabs<Tab>
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'conversation', label: t('Conversation'), icon: MessageSquare },
                { value: 'notes', label: t('Notes'), icon: StickyNote },
                { value: 'activite', label: t('Activité'), icon: History },
              ]}
            />
            {tab === 'conversation' && (API_MODE ? <ApiContactThread contact={{ lead_id: lead.id }} name={lead.name} company={lead.company} lang={lang} fill /> : <ThreadPanel thread={thread} phone={lead.phone} lang={lang} />)}
            {tab === 'activite' && <Timeline items={activity} fill />}
            {tab === 'notes' && API_MODE && <ApiNotes fill subject="lead" id={lead.id} company={lead.company} />}
            {tab === 'notes' && !API_MODE && <Notes fill canDelete={access.canDelete} initial={lead.id === 'l3' ? [{ at: t('Hier'), by: 'Hélène Petitpas', text: t('Le CA se réunit jeudi. Demander les plans des toits.') }] : []} />}
          </>
        }
      />

      {API_MODE && editing && <EditLeadDrawer lead={lead} onClose={() => setEditing(false)} />}

      <Drawer
        open={booking}
        onClose={() => {
          setBooking(false)
          setSlot(null)
        }}
        title={t('Réserver une estimation')}
      >
        {API_MODE ? (
          <div className="p-5 space-y-5">
            <Field label={t('Représentant')}>
              <Dropdown className="form-input" value={bookRep} onChange={(e) => setBookRep(e.target.value)} aria-label={t('Représentant')}>
                <option value="">{t('Choisir…')}</option>
                {ownerChoices.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Dropdown>
            </Field>
            {slots.length > 0 && (
              <div>
                <p className="label-caps mb-2">{t('Prochaines plages')}</p>
                <div className="flex flex-wrap gap-2">
                  {slots.flatMap((d) =>
                    d.times.map((time) => {
                      const iso = dayIso(d.index)
                      const h = slotHour(time)
                      const on = bookDate === iso && bookHour === h
                      return (
                        <button key={`${iso}-${time}`} type="button" onClick={() => (setBookDate(iso), setBookHour(h), setBookError(null))} className={cn('h-9 px-3 rounded-md text-sm font-semibold border', on ? 'bg-primary text-white border-primary' : 'border-hairline-strong text-ink-secondary hover:border-primary')}>
                          {d.day} · {hourLabel(h)}
                        </button>
                      )
                    }),
                  )}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Date')}>
                <input type="date" className="form-input" min={dayIso(TODAY_DAY)} value={bookDate} onChange={(e) => (setBookDate(e.target.value), setBookError(null))} />
              </Field>
              <Field label={t('Heure')}>
                <Dropdown className="form-input" value={bookHour === null ? '' : String(bookHour)} onChange={(e) => (setBookHour(e.target.value === '' ? null : Number(e.target.value)), setBookError(null))} aria-label={t('Heure')}>
                  <option value="">{t('Choisir…')}</option>
                  {bookTimes.map((h) => (
                    <option key={h} value={String(h)}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </Dropdown>
              </Field>
            </div>
            {bookDate && holidayOn(bookDate) && <p className="text-xs text-tone-critical-ink">{t('Jour férié : {name}', { name: t(holidayOn(bookDate)!) })}</p>}
            {bookError && (
              <p className="text-sm text-tone-critical-ink" role="alert">
                {bookError}
              </p>
            )}
            <button
              disabled={bookBusy}
              className="btn btn-md btn-primary w-full"
              onClick={() =>
                void bookVisit().then((ok) => {
                  if (ok) setBooking(false)
                })
              }
            >
              {bookBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
              {t('Confirmer')}
            </button>
          </div>
        ) : (
        <div className="p-5 space-y-5">
          <div className="flex items-center gap-3">
            <RepAvatar id={rep.id} size="md" />
            <p className="text-sm font-semibold">{rep.name}</p>
          </div>
          {slots.map((d) => (
            <div key={d.day}>
              <p className="label-caps mb-2">{t(d.day)}</p>
              <div className="flex flex-wrap gap-2">
                {d.times.map((time) => {
                  const key = `${d.day} · ${time}`
                  return (
                    <button key={key} onClick={() => setSlot(key)} className={cn('h-9 px-3 rounded-md text-sm font-semibold border', slot === key ? 'bg-primary text-white border-primary' : 'border-hairline-strong text-ink-secondary hover:border-primary')}>
                      {t(time)}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          <button
            disabled={!slot}
            className="btn btn-md btn-primary w-full"
            onClick={() => {
              book(slot!)
              setBooking(false)
              setSlot(null)
            }}
          >
            <CalendarCheck className="w-4 h-4" />
            {t('Confirmer')}
          </button>
        </div>
        )}
      </Drawer>
    </Page>
  )
}

/** API mode: edit the lead's contact details, source and request (PATCH /leads/:id). */
function EditLeadDrawer({ lead, onClose }: { lead: NonNullable<ReturnType<typeof leadById>>; onClose: () => void }) {
  const sources = activeSources()
  const [f, setF] = useState({ name: lead.name, phone: lead.phone, email: lead.email ?? '', city: lead.city, address: lead.address ?? '', channel: lead.channel, message: lead.message })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!f.name.trim()) return setError(t('Entrez le nom du contact.'))
    if (!f.phone.trim() && !f.email.trim()) return setError(t('Entrez un téléphone ou un courriel.'))
    if (f.phone.trim() && !isValidPhone(f.phone)) return setError(t('Numéro de téléphone invalide (10 chiffres attendus).'))
    setBusy(true)
    setError(null)
    // Only what changed: re-sending the source would fail for a deactivated source, and the name would be re-split.
    const orig = { name: lead.name, phone: lead.phone, email: lead.email ?? '', city: lead.city, address: lead.address ?? '', channel: lead.channel, message: lead.message }
    const patch: LeadPatch = {}
    for (const k of Object.keys(f) as (keyof typeof f)[]) if (f[k].trim() !== orig[k].trim()) patch[k] = f[k]
    if (!Object.keys(patch).length) return onClose()
    try {
      await apiUpdateLead(lead.id, patch)
      toast(t('Lead enregistré'))
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Drawer open onClose={onClose} title={t('Modifier le lead')}>
      <form onSubmit={submit} noValidate className="p-5 space-y-4">
        <Field label={t('Nom du contact')}>
          <input className="form-input" value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t('Téléphone')}>
            <input className="form-input tnum" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
          </Field>
          <Field label={t('Courriel')}>
            <input className="form-input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
          </Field>
          <Field label={t('Adresse')}>
            <input className="form-input" value={f.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
          <Field label={t('Ville')}>
            <input className="form-input" value={f.city} onChange={(e) => set('city', e.target.value)} />
          </Field>
        </div>
        <Field label={t('Source')}>
          <Dropdown className="form-input" value={f.channel} onChange={(e) => set('channel', e.target.value)}>
            {!sources.includes(f.channel) && <option value={f.channel}>{t(f.channel)}</option>}
            {sources.map((s) => (
              <option key={s} value={s}>
                {t(s)}
              </option>
            ))}
          </Dropdown>
        </Field>
        <Field label={t('Demande du client')}>
          <textarea className="form-input min-h-24 py-2" rows={4} value={f.message} onChange={(e) => set('message', e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-xs font-semibold text-tone-critical-ink">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            {t('Annuler')}
          </button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
            {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
            {t('Enregistrer')}
          </button>
        </div>
      </form>
    </Drawer>
  )
}

/** "tel:" link for a displayed phone number. */
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
