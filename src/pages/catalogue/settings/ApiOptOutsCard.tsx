/**
 * Paramètres → Suivis automatiques → Désabonnements (STOP) with the backend. GET /companies/:id/opt-outs lists the
 * clients whose latest consent for a channel is a withdrawal (a STOP reply, the unsubscribe link, or recorded by hand);
 * follow-ups already skip them. Resubscribing, or adding someone by hand, is a new consent row
 * (POST /clients/:id/consents): consents are append-only, so the history stays.
 */
import { useEffect, useState } from 'react'
import { LoaderCircle, Mail, MessageSquare, Plus, ShieldOff } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import { formatPhone } from '../../../api/mappers'
import type { ApiOptOut, ConsentChannel } from '../../../api/types'
import { Card, Empty } from '../../../components/ui'
import { Dropdown } from '../../../components/dropdown'
import { ErrorState, SkeletonRows, confirmAction } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import type { CompanyId } from '../../../data/mock'
import { toast } from '../../../lib/toast'
import { locale, t } from '../../../i18n'

const digits = (s: string | undefined | null) => (s ?? '').replace(/\D/g, '').slice(-10)
const nameOf = (o: ApiOptOut) => o.organization_name || [o.first_name, o.last_name].filter(Boolean).join(' ') || t('Client sans nom')
const when = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })
const SOURCE: Record<string, string> = { sms: 'Réponse STOP', email: 'Lien de désabonnement', verbal: 'À la main', written: 'À la main', web_form: 'Formulaire web', portal: 'Portail client' }

export function ApiOptOutsCard({ company }: { company: CompanyId }) {
  const uuid = companyUuid(company)
  const role = roleIn(company)
  const canEdit = role === 'admin' || role === 'coordination' || role === 'representative'
  const [state, setState] = useState<{ key: string; list: ApiOptOut[]; error?: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [entry, setEntry] = useState('')
  const [channel, setChannel] = useState<ConsentChannel>('sms')
  const [busy, setBusy] = useState<string | null>(null)
  const key = `${uuid}/${attempt}`

  useEffect(() => {
    if (!uuid) return
    let live = true
    api.listOptOuts(uuid).then(
      (list) => live && setState({ key, list }),
      (e) => live && setState({ key, list: [], error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [uuid, key])

  const loaded = state?.key === key ? state : null
  const reload = () => setAttempt((n) => n + 1)

  const resubscribe = async (o: ApiOptOut) => {
    const ok = await confirmAction({
      title: t('Réabonner {name}?', { name: nameOf(o) }),
      body: t('Faites-le seulement si le client a redonné son consentement par écrit (ex. il a répondu START). Sinon, lui écrire contrevient à la Loi 25 et aux règles du CRTC.'),
      confirmLabel: t('Réabonner'),
      danger: true,
    })
    if (!ok) return
    setBusy(`${o.client_id}/${o.channel}`)
    try {
      await api.recordConsent(o.client_id, { channel: o.channel, is_granted: true, source: 'written', evidence: t('Réabonné depuis Paramètres › Suivis automatiques') })
      toast(t('{name} réabonné', { name: nameOf(o) }))
      reload()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  /** Manual add: the company's client with this phone (texto) or e-mail (courriel), found with GET /clients?search=. */
  const add = async () => {
    const value = entry.trim()
    if (!value) return
    if (channel === 'sms' && digits(value).length !== 10) return toast(t('Numéro invalide (10 chiffres)'))
    setBusy('add')
    try {
      const found = await api.listClients({ company: uuid, search: channel === 'sms' ? digits(value) : value, limit: 50 })
      const match =
        channel === 'sms'
          ? found.items.find((c) => [c.phone, c.alternate_phone].some((p) => digits(p) === digits(value)))
          : found.items.find((c) => c.email?.trim().toLowerCase() === value.toLowerCase())
      if (!match) {
        toast(channel === 'sms' ? t('Aucun client avec ce numéro.') : t('Aucun client avec ce courriel.'))
        return
      }
      await api.recordConsent(match.id, { channel, is_granted: false, source: 'verbal', evidence: t('Ajouté à la main depuis Paramètres › Suivis automatiques') })
      const name = match.organization_name || [match.first_name, match.last_name].filter(Boolean).join(' ') || t('Client sans nom')
      toast(t('{name} ne recevra plus de {channel}', { name, channel: channel === 'sms' ? t('textos') : t('courriels') }))
      setEntry('')
      reload()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card title={t('Désabonnements (STOP)')} icon={ShieldOff} pad={false}>
      <p className="px-5 py-3 text-xs text-ink-mute">
        {t('Quand un client répond STOP (ou ARRÊT) à un texto, ou clique le lien de désabonnement d’un courriel, son consentement est retiré pour ce canal : les relances et rappels ne lui sont plus envoyés.')}
      </p>
      {!loaded ? (
        <SkeletonRows rows={2} />
      ) : loaded.error ? (
        <ErrorState onRetry={reload}>{loaded.error}</ErrorState>
      ) : loaded.list.length === 0 ? (
        <Empty icon={ShieldOff} title={t('Aucun client désabonné')} />
      ) : (
        <ul className="divide-y divide-hairline border-t border-hairline">
          {loaded.list.map((o) => {
            const Icon = o.channel === 'sms' ? MessageSquare : Mail
            const contact = o.channel === 'sms' ? (o.phone ? formatPhone(o.phone) : '') : (o.email ?? '')
            const id = `${o.client_id}/${o.channel}`
            return (
              <li key={id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <Icon className="w-4 h-4 text-ink-mute shrink-0" aria-label={o.channel === 'sms' ? t('Texto') : t('Courriel')} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{nameOf(o)}</span>
                  <span className="block truncate text-2xs text-ink-mute tnum">
                    {[contact, t(SOURCE[o.source] ?? 'À la main'), when(o.withdrawn_at)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {canEdit && (
                  <button className="btn btn-xs btn-ghost shrink-0" disabled={busy !== null} onClick={() => void resubscribe(o)}>
                    {busy === id && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
                    {t('Réabonner')}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {canEdit && (
        <form
          className="flex flex-wrap gap-2 p-3 border-t border-hairline bg-sand/40"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <Dropdown className="form-input w-32" value={channel} onChange={(e) => setChannel(e.target.value as ConsentChannel)} aria-label={t('Canal')}>
            <option value="sms">{t('Texto')}</option>
            <option value="email">{t('Courriel')}</option>
          </Dropdown>
          <input
            className="form-input flex-1 min-w-[10rem] tnum"
            inputMode={channel === 'sms' ? 'tel' : 'email'}
            placeholder={channel === 'sms' ? t('Numéro du client') : t('Courriel du client')}
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            aria-label={channel === 'sms' ? t('Numéro à désabonner') : t('Courriel à désabonner')}
          />
          <button className="btn btn-md btn-secondary" disabled={!entry.trim() || busy !== null}>
            {busy === 'add' ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {t('Ajouter')}
          </button>
        </form>
      )}
    </Card>
  )
}
