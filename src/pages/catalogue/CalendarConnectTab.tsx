/** Settings → Agendas connectés (calendar area): each user connects their Google Calendar (mock OAuth in demo mode). */
import { useState } from 'react'
import { CalendarCheck2, CalendarOff, CalendarSync, LoaderCircle, Plug, RefreshCw, TriangleAlert, Unplug } from 'lucide-react'
import { Badge, Card, RepAvatar } from '../../components/ui'
import { Notice, confirmAction } from '../../components/states'
import { useAuth } from '../../auth/AuthContext'
import { ACCOUNTS } from '../../auth/permissions'
import { REPS, repById } from '../../data/mock'
import { request, useStore } from '../../data/store'
import { BUSY_BLOCKS, CALENDAR_LINKS, PROVIDER_LABEL, calendarLink, connectCalendar, disconnectCalendar, syncCalendar, type CalendarProvider } from '../../data/calendar'
import { toast } from '../../lib/toast'
import { cn, formatHour } from '../../lib/utils'
import { locale, t } from '../../i18n'
import { shortDay } from '../agenda/jobs'
import { API_MODE } from '../../api/config'
import { ApiCalendarConnectTab } from './ApiCalendarConnectTab'

const syncLabel = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The Google « G » mark, on a white tile. */
export function GoogleLogo({ className }: { className?: string }) {
  return (
    <span className={cn('w-9 h-9 rounded-lg bg-white border border-hairline flex items-center justify-center shrink-0', className)} aria-hidden="true">
      <svg viewBox="0 0 48 48" className="w-5 h-5">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
    </span>
  )
}

export function CalendarConnectTab() {
  return API_MODE ? <ApiCalendarConnectTab /> : <MockCalendarConnectTab />
}

/** Demo mode: a pretend connection (no server). */
function MockCalendarConnectTab() {
  useStore()
  const { user, can } = useAuth()
  const repId = user?.repId ?? ''
  const email = user?.email ?? ''
  const link = calendarLink(repId)
  const [busy, setBusy] = useState<`connect-${CalendarProvider}` | 'sync' | null>(null)
  const [failed, setFailed] = useState(false)

  const connect = (p: CalendarProvider, fail = false) => {
    setBusy(`connect-${p}`)
    setFailed(false)
    request(true, { ms: 1400, fail })
      .then(() => {
        connectCalendar(repId, p, email)
        toast(t('{p} connecté · {email}', { p: PROVIDER_LABEL[p], email }))
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(null))
  }
  const sync = () => {
    setBusy('sync')
    request(true, { ms: 900 })
      .then(() => {
        syncCalendar(repId)
        toast(t('Agenda synchronisé'))
      })
      .finally(() => setBusy(null))
  }
  const disconnect = async () => {
    if (!link) return
    const ok = await confirmAction({
      title: t('Déconnecter {p}?', { p: PROVIDER_LABEL[link.provider] }),
      body: t('Les plages occupées de cet agenda ne bloqueront plus la réservation de vos visites.'),
      confirmLabel: t('Déconnecter'),
      danger: true,
    })
    if (!ok) return
    disconnectCalendar(repId)
    toast(t('Agenda déconnecté'))
  }

  const myBlocks = link?.status === 'connecte' ? BUSY_BLOCKS.filter((b) => b.repId === repId).sort((a, b) => a.day - b.day || a.start - b.start) : []

  return (
    <div className="space-y-4">
      <Card title={t('Mon agenda externe')} icon={CalendarSync}>
        <div className="space-y-4">
          <Notice tone="info">
            {t('Connectez votre Google Agenda : les plages occupées (congés, rendez-vous personnels) bloquent la réservation de visites dans Hillman Centrale. Seule la disponibilité est importée, jamais le titre ni le détail de vos événements.')}
          </Notice>
          {!user ? null : link ? (
            <div className="rounded-xl border border-hairline p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <GoogleLogo />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink flex flex-wrap items-center gap-2">
                    {t(PROVIDER_LABEL[link.provider])}
                    {link.status === 'connecte' ? (
                      <Badge tone="good" dot>
                        {t('Connecté')}
                      </Badge>
                    ) : (
                      <Badge tone="critical" dot>
                        {t('Erreur de synchronisation')}
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-ink-mute truncate">{t('Connecté en tant que {email}', { email: link.email })}</p>
                  <p className="text-xs text-ink-mute">{t('Dernière synchronisation : {when}', { when: syncLabel(link.lastSync) })}</p>
                </div>
              </div>
              {link.status === 'erreur' && (
                <Notice tone="critical">
                  {t(link.error ?? 'La synchronisation a échoué.')} {t('Vos plages occupées ne sont plus importées.')}
                </Notice>
              )}
              <div className="flex flex-wrap gap-2">
                {link.status === 'erreur' ? (
                  <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => connect(link.provider)}>
                    {busy?.startsWith('connect') ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                    {t('Reconnecter')}
                  </button>
                ) : (
                  <button className="btn btn-sm btn-secondary" disabled={!!busy} onClick={sync}>
                    <RefreshCw className={cn('w-4 h-4', busy === 'sync' && 'animate-spin')} />
                    {busy === 'sync' ? t('Synchronisation…') : t('Synchroniser maintenant')}
                  </button>
                )}
                <button className="btn btn-sm btn-ghost hover:text-tone-critical-ink" disabled={!!busy} onClick={disconnect}>
                  <Unplug className="w-4 h-4" />
                  {t('Déconnecter')}
                </button>
              </div>
              {link.status === 'connecte' && (
                <div>
                  <p className="label-caps mb-1.5">{t('Plages occupées importées')}</p>
                  {myBlocks.length === 0 ? (
                    <p className="text-xs text-ink-mute">{t('Aucune plage occupée dans les 30 prochains jours.')}</p>
                  ) : (
                    <ul className="text-xs text-ink-secondary space-y-1">
                      {myBlocks.map((b) => (
                        <li key={b.id} className="flex items-center gap-2">
                          <CalendarOff className="w-3.5 h-3.5 text-ink-mute" />
                          <span className="tnum">
                            {shortDay(b.day)} · {formatHour(b.start)} – {formatHour(b.end)}
                          </span>
                          <span className="text-ink-mute">{t('Occupé')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <button disabled={!!busy} onClick={() => connect('google')} className="w-full sm:max-w-sm rounded-xl border border-hairline p-4 flex items-center gap-3 text-left hover:border-primary disabled:opacity-70">
                <GoogleLogo />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{t(PROVIDER_LABEL.google)}</span>
                  <span className="block text-xs text-ink-mute">{busy === 'connect-google' ? t('Redirection vers {p}…', { p: 'Google' }) : t('Connecter')}</span>
                </span>
                {busy === 'connect-google' ? <LoaderCircle className="w-4 h-4 animate-spin text-ink-mute" /> : <Plug className="w-4 h-4 text-ink-mute" />}
              </button>
              {failed && (
                <Notice tone="critical">
                  {t('La connexion a échoué ou a été annulée. Réessayez; si le problème persiste, vérifiez que votre compte autorise l’accès aux agendas.')}
                </Notice>
              )}
              <button className="text-xs text-ink-mute underline" disabled={!!busy} onClick={() => connect('google', true)}>
                {t('Démo : simuler un échec de connexion')}
              </button>
            </div>
          )}
        </div>
      </Card>

      {can('calendar.allReps') && (
        <Card title={t('Agendas de l’équipe')} icon={CalendarCheck2} pad={false}>
          <ul className="divide-y divide-hairline">
            {ACCOUNTS.filter((a) => a.status !== 'desactive' && repById(a.repId)).map((a) => {
              const l = CALENDAR_LINKS.find((x) => x.repId === a.repId)
              return (
                <li key={a.id} className="px-5 py-3 flex flex-wrap items-center gap-3">
                  <RepAvatar id={a.repId} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink truncate">{a.name}</p>
                    <p className="text-xs text-ink-mute truncate">{l ? `${PROVIDER_LABEL[l.provider]} · ${l.email} · ${t('synchro {when}', { when: syncLabel(l.lastSync) })}` : t(REPS.find((r) => r.id === a.repId)?.role ?? '')}</p>
                  </div>
                  {!l ? (
                    <Badge>{t('Non connecté')}</Badge>
                  ) : l.status === 'connecte' ? (
                    <Badge tone="good" dot>
                      {t('Connecté')}
                    </Badge>
                  ) : (
                    <Badge tone="critical">
                      <TriangleAlert className="w-3 h-3" />
                      {t('À reconnecter')}
                    </Badge>
                  )}
                  {l?.status === 'erreur' && (
                    <button className="btn btn-xs btn-quiet" onClick={() => toast(t('Rappel envoyé à {name} pour reconnecter son agenda', { name: a.name.split(' ')[0] }))}>
                      {t('Relancer')}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
    </div>
  )
}
