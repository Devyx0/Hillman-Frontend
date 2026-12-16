/**
 * Profil / Paramètres → Agendas connectés with the backend. Each user connects their own Google calendar:
 * POST /calendar-connections/:provider/authorize opens the provider's consent page, which sends the user back to the
 * app with ?calendar=pending&pending=… (CalendarReturn, mounted in the layout, confirms it). Only free/busy times
 * are read, never titles; they block bookings on the server and show as « Occupé » in the agenda.
 * GET /calendar-connections (own; admin and coordination: a member's with user_id), POST …/:id/sync, DELETE …/:id.
 * `providers` is empty until the server has the Google OAuth keys.
 */
import { useEffect, useState } from 'react'
import { CalendarCheck2, CalendarOff, CalendarSync, LoaderCircle, Plug, RefreshCw, Unplug } from 'lucide-react'
import * as api from '../../api/endpoints'
import { errorMessage } from '../../api/http'
import type { ApiCalendarBusyTime, ApiCalendarConnection, ApiCalendarConnections, CalendarProviderName } from '../../api/types'
import { Badge, Card, RepAvatar } from '../../components/ui'
import { ErrorState, Notice, SkeletonRows, confirmAction } from '../../components/states'
import { useAuth } from '../../auth/AuthContext'
import { PROVIDER_LABEL } from '../../data/calendar'
import { calendarSyncInfo } from '../../data/agenda-api'
import { toast } from '../../lib/toast'
import { cn } from '../../lib/utils'
import { locale, t } from '../../i18n'
import { agendaReps } from '../agenda/calendar'
import { GoogleLogo } from './CalendarConnectTab'

/** Fired after a connection changes (confirmed on return, synced, removed): open cards read again. */
const CHANGED = 'hillman:calendar-connections'
const changed = () => {
  calendarSyncInfo(true)
  window.dispatchEvent(new Event(CHANGED))
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—')
const range = (b: ApiCalendarBusyTime) => {
  const s = new Date(b.starts_at)
  const e = new Date(b.ends_at)
  const day = (d: Date) => d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })
  const hour = (d: Date) => d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  return s.toDateString() === e.toDateString() ? `${day(s)} · ${hour(s)} – ${hour(e)}` : `${day(s)} ${hour(s)} – ${day(e)} ${hour(e)}`
}

const Logo = (_: { provider: CalendarProviderName }) => <GoogleLogo />

function StatusBadge({ c }: { c: ApiCalendarConnection }) {
  if (c.status === 'active')
    return (
      <Badge tone="good" dot>
        {t('Connecté')}
      </Badge>
    )
  if (c.status === 'error')
    return (
      <Badge tone="warn" dot>
        {t('Erreur de lecture')}
      </Badge>
    )
  return (
    <Badge tone="critical" dot>
      {t('À reconnecter')}
    </Badge>
  )
}

/** Send the browser to the provider's consent page. */
async function startConnect(provider: CalendarProviderName) {
  const { url } = await api.authorizeCalendar(provider)
  window.location.assign(url)
}

export function ApiCalendarConnectTab() {
  const { user, can } = useAuth()
  const [state, setState] = useState<{ data?: ApiCalendarConnections; error?: string } | null>(null)
  const [busyTimes, setBusyTimes] = useState<ApiCalendarBusyTime[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      api.listCalendarConnections().then(
        (data) => {
          if (!live) return
          setState({ data })
          const mine = data.connections[0]
          if (mine?.status === 'active' || mine?.status === 'error') {
            const from = new Date()
            const to = new Date(from.getTime() + 30 * 86_400_000)
            api.listCalendarBusyTimes({ from: from.toISOString(), to: to.toISOString(), user_id: mine.user_id }).then(
              (b) => live && setBusyTimes(b),
              () => live && setBusyTimes([]),
            )
          } else setBusyTimes(null)
        },
        (e) => live && setState({ error: errorMessage(e) }),
      )
    void load()
    window.addEventListener(CHANGED, load)
    return () => {
      live = false
      window.removeEventListener(CHANGED, load)
    }
  }, [attempt])

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    if (busy) return
    setBusy(key)
    try {
      await fn()
      if (done) toast(done)
      changed()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const connect = async (provider: CalendarProviderName) => {
    setBusy(`connect-${provider}`)
    try {
      await startConnect(provider) // leaves the page
    } catch (e) {
      toast(errorMessage(e))
      setBusy(null)
    }
  }
  const disconnect = async (c: ApiCalendarConnection) => {
    const ok = await confirmAction({
      title: t('Déconnecter {p}?', { p: PROVIDER_LABEL[c.provider] }),
      body: t('Les plages occupées de cet agenda ne bloqueront plus la réservation de vos visites.'),
      confirmLabel: t('Déconnecter'),
      danger: true,
    })
    if (ok) await act('disconnect', () => api.deleteCalendarConnection(c.id), t('Agenda déconnecté'))
  }

  const data = state?.data
  const mine = data?.connections[0]
  const offered = data?.providers ?? []

  return (
    <div className="space-y-4">
      <Card title={t('Mon agenda externe')} icon={CalendarSync}>
        <div className="space-y-4">
          <Notice tone="info">
            {t('Connectez votre Google Agenda : les plages occupées (congés, rendez-vous personnels) bloquent la réservation de visites dans Hillman Centrale. Seule la disponibilité est importée, jamais le titre ni le détail de vos événements.')}
          </Notice>
          {!state ? (
            <SkeletonRows rows={2} />
          ) : state.error ? (
            <ErrorState onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>
          ) : !user ? null : mine ? (
            <div className="rounded-xl border border-hairline p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <Logo provider={mine.provider} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink flex flex-wrap items-center gap-2">
                    {t(PROVIDER_LABEL[mine.provider])}
                    <StatusBadge c={mine} />
                  </p>
                  {mine.account_email && <p className="text-xs text-ink-mute truncate">{t('Connecté en tant que {email}', { email: mine.account_email })}</p>}
                  <p className="text-xs text-ink-mute">{t('Dernière synchronisation : {when}', { when: when(mine.last_success_at ?? mine.last_synced_at) })}</p>
                </div>
              </div>
              {mine.status !== 'active' && (
                <Notice tone={mine.status === 'revoked' ? 'critical' : 'warn'}>
                  {mine.status === 'revoked' ? t('L’accès à cet agenda a été retiré ou a expiré. Reconnectez-le pour importer vos plages occupées.') : t('La dernière lecture a échoué; elle sera réessayée.')}
                  {mine.last_error && <span className="block text-2xs mt-1">{mine.last_error}</span>}
                </Notice>
              )}
              <div className="flex flex-wrap gap-2">
                {mine.status === 'revoked' ? (
                  <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => void connect(mine.provider)}>
                    {busy?.startsWith('connect') ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                    {t('Reconnecter')}
                  </button>
                ) : (
                  <button className="btn btn-sm btn-secondary" disabled={!!busy} onClick={() => void act('sync', () => api.syncCalendarConnection(mine.id), t('Agenda synchronisé'))}>
                    <RefreshCw className={cn('w-4 h-4', busy === 'sync' && 'animate-spin')} />
                    {busy === 'sync' ? t('Synchronisation…') : t('Synchroniser maintenant')}
                  </button>
                )}
                <button className="btn btn-sm btn-ghost hover:text-tone-critical-ink" disabled={!!busy} onClick={() => void disconnect(mine)}>
                  <Unplug className="w-4 h-4" />
                  {t('Déconnecter')}
                </button>
              </div>
              {busyTimes && (
                <div>
                  <p className="label-caps mb-1.5">{t('Plages occupées importées')}</p>
                  {busyTimes.length === 0 ? (
                    <p className="text-xs text-ink-mute">{t('Aucune plage occupée dans les 30 prochains jours.')}</p>
                  ) : (
                    <ul className="text-xs text-ink-secondary space-y-1">
                      {busyTimes.slice(0, 20).map((b, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <CalendarOff className="w-3.5 h-3.5 text-ink-mute shrink-0" />
                          <span className="tnum">{range(b)}</span>
                          <span className="text-ink-mute">{t('Occupé')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : offered.length === 0 ? (
            <Notice tone="warn">{t('La connexion de Google Agenda n’est pas encore activée sur le serveur.')}</Notice>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3 sm:max-w-xl">
              {offered.map((p) => (
                <button key={p} disabled={!!busy} onClick={() => void connect(p)} className="rounded-xl border border-hairline p-4 flex items-center gap-3 text-left hover:border-primary disabled:opacity-70">
                  <Logo provider={p} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">{t(PROVIDER_LABEL[p])}</span>
                    <span className="block text-xs text-ink-mute">{busy === `connect-${p}` ? t('Redirection vers Google…') : t('Connecter')}</span>
                  </span>
                  {busy === `connect-${p}` ? <LoaderCircle className="w-4 h-4 animate-spin text-ink-mute" /> : <Plug className="w-4 h-4 text-ink-mute" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </Card>
      {can('calendar.allReps') && data && (offered.length > 0 || data.connections.length > 0) && <TeamCalendars />}
    </div>
  )
}

/** Admin / coordination: each rep's connection (GET /calendar-connections?user_id=…). */
function TeamCalendars() {
  const reps = agendaReps()
  const [rows, setRows] = useState<Record<string, ApiCalendarConnection | null | 'error'>>({})
  useEffect(() => {
    let live = true
    const load = () =>
      Promise.all(
        reps.map((r) =>
          api.listCalendarConnections(r.id).then(
            (d) => [r.id, d.connections[0] ?? null] as const,
            () => [r.id, 'error'] as const,
          ),
        ),
      ).then((list) => live && setRows(Object.fromEntries(list)))
    void load()
    window.addEventListener(CHANGED, load)
    return () => {
      live = false
      window.removeEventListener(CHANGED, load)
    }
    // The rep list is read once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <Card title={t('Agendas de l’équipe')} icon={CalendarCheck2} pad={false}>
      <ul className="divide-y divide-hairline">
        {reps.map((r) => {
          const c = rows[r.id]
          return (
            <li key={r.id} className="px-5 py-3 flex flex-wrap items-center gap-3">
              <RepAvatar id={r.id} size="md" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink truncate">{r.name}</p>
                <p className="text-xs text-ink-mute truncate">
                  {c && c !== 'error' ? [t(PROVIDER_LABEL[c.provider]), c.account_email, t('synchro {when}', { when: when(c.last_success_at ?? c.last_synced_at) })].filter(Boolean).join(' · ') : ''}
                </p>
              </div>
              {c === undefined ? <LoaderCircle className="w-4 h-4 animate-spin text-ink-mute" /> : c === 'error' ? <Badge>{t('Inconnu')}</Badge> : c ? <StatusBadge c={c} /> : <Badge>{t('Non connecté')}</Badge>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

const RETURN_KEYS = ['calendar', 'provider', 'pending', 'reason']
const REASON: Record<string, string> = {
  denied: 'Accès refusé : la connexion a été annulée.',
  expired: 'Le lien de connexion a expiré. Réessayez.',
  failed: 'La connexion a échoué. Réessayez.',
  unavailable: 'La connexion de cet agenda n’est pas activée sur le serveur.',
}

/**
 * Back from Google: CALENDAR_RETURN_URL + ?calendar=pending&pending=… (in the query, or inside the hash
 * route with the hash router). Confirms the connection once, then removes the parameters from the address bar.
 */
export function CalendarReturn() {
  useEffect(() => {
    const check = () => {
      const search = new URLSearchParams(window.location.search)
      const [route, hashQuery = ''] = window.location.hash.split('?')
      const inHash = new URLSearchParams(hashQuery)
      const params = search.get('calendar') ? search : inHash.get('calendar') ? inHash : null
      if (!params) return
      const status = params.get('calendar')
      const pending = params.get('pending')
      const reason = params.get('reason') ?? 'failed'
      for (const k of RETURN_KEYS) {
        search.delete(k)
        inHash.delete(k)
      }
      const q = search.toString()
      const hq = inHash.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}${route}${hq ? `?${hq}` : ''}`)
      if (status === 'pending' && pending) {
        api.confirmCalendar(pending).then(
          (c) => {
            toast(t('{p} connecté · {email}', { p: PROVIDER_LABEL[c.provider], email: c.account_email ?? '' }))
            changed()
          },
          (e) => toast(errorMessage(e)),
        )
      } else if (status === 'error') toast(t(REASON[reason] ?? REASON.failed))
    }
    check()
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [])
  return null
}
