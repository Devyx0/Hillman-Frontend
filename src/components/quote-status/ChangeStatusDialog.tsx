/**
 * Manual status change at the office (PDF item 5): accepted by phone, refused with a reason, paid.
 *
 *   const { change, dialog, canChange } = useChangeStatus({ via: 'liste' })
 *   await change(quote.id, 'Refusé')   // opens the reason dialog; resolves false if cancelled
 *   …
 *   return <>{…}{dialog}</>
 *
 * Statuses "Refusé", "Signé" and "Payé" open `ChangeStatusDialog`; the others apply right away.
 * Every change goes through `changeQuoteStatus` (store) so lists, pipeline and KPIs update.
 */
import { canSetStatus } from './signed'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CalendarCheck, CircleCheck, CircleX, X } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { TODAY } from '../../data/mock'
import { REFUSAL_REASONS, STATUS_DEFS } from '../../data/settings'
import { changeQuoteStatus, quoteById, type StatusChange } from '../../data/store'
import { companyUuid } from '../../data/api-sync'
import { useRefusalChoices } from '../../data/refusal-reasons'
import { API_MODE } from '../../api/config'
import { createNote } from '../../api/endpoints'
import { errorMessage } from '../../api/http'
import { PICKABLE_STATUSES } from '../../api/mappers'
import { changeStatus as apiChangeStatus } from '../../data/actions'
import { t } from '../../i18n'
import { toast } from '../../lib/toast'
import { cn } from '../../lib/utils'
import { Notice } from '../states'
import { StatusBadge } from '../ui'

/** Statuses that need details before they are applied. */
export const STATUSES_WITH_DIALOG = ['Refusé', 'Signé', 'Payé']


export interface StatusDetails {
  reason?: string
  comment?: string
  paidAt?: string
}

/** Dialog asking for the details of a manual status change. Strings are translated inside. */
export function ChangeStatusDialog({ ids, status, onConfirm, onCancel }: { ids: string[]; status: string; onConfirm: (d: StatusDetails) => void | Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [paidAt, setPaidAt] = useState(TODAY)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  const nos = ids.map((id) => quoteById(id)?.no).filter(Boolean) as string[]
  const which = nos.length > 3 ? t('{list} et {n} autres', { list: nos.slice(0, 3).join(', '), n: nos.length - 3 }) : nos.join(', ')
  const many = ids.length > 1
  const stops = STATUS_DEFS.find((s) => s.name === status)?.stopsFollowUps ?? ['Refusé', 'Signé', 'Payé'].includes(status)
  // With the server: the company's own refusal reasons (value = the reason's key); « Autre » is the built-in « other ».
  const serverReasons = useRefusalChoices(API_MODE ? (ids.map((id) => companyUuid(quoteById(id)?.company)).filter(Boolean) as string[]) : [])
  const reasons = API_MODE ? serverReasons.map((r) => ({ value: r.key, label: r.label })) : REFUSAL_REASONS.map((r) => ({ value: r, label: r }))
  const needsComment = reason === (API_MODE ? 'other' : 'Autre')

  let title: string
  let icon: ReactNode
  let body: ReactNode = null
  let valid = true
  if (status === 'Refusé') {
    title = many ? t('Marquer {n} soumissions comme refusées', { n: ids.length }) : t('Marquer comme refusée')
    icon = <CircleX className="w-5 h-5 text-tone-critical" />
    valid = !!reason && reasons.some((r) => r.value === reason) && (!needsComment || !!comment.trim())
    body = (
      <>
        <fieldset>
          <legend className="label-caps mb-1.5">{t('Raison du refus')}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {reasons.map((r) => (
              <label key={r.value} className={cn('flex items-center gap-2 px-2.5 py-2 rounded-md border text-sm cursor-pointer', reason === r.value ? 'border-primary bg-primary-wash text-ink' : 'border-hairline-strong text-ink-secondary hover:bg-sand')}>
                <input type="radio" name="refusal-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="accent-[var(--color-primary)]" />
                {t(r.label)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1 mt-3">
          <span className="label-caps">{needsComment ? t('Commentaire') : t('Commentaire (facultatif)')}</span>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} className="form-input py-2 h-auto" placeholder={t('ex. prix du concurrent, date reportée…')} />
        </label>
      </>
    )
  } else if (status === 'Signé') {
    title = many ? t('Marquer {n} soumissions comme acceptées', { n: ids.length }) : t('Marquer comme acceptée')
    icon = <CircleCheck className="w-5 h-5 text-tone-good" />
    body = (
      <>
        <p className="text-sm text-ink-secondary">{t("Le client a accepté par téléphone ou en personne? La soumission sera marquée signée aujourd'hui, sans signature en ligne.")}</p>
        <label className="flex flex-col gap-1 mt-3">
          <span className="label-caps">{t('Note (facultatif)')}</span>
          <input value={comment} onChange={(e) => setComment(e.target.value)} className="form-input" placeholder={t('ex. accepté par téléphone')} />
        </label>
      </>
    )
  } else if (status === 'Payé') {
    title = many ? t('Marquer {n} soumissions comme payées', { n: ids.length }) : t('Marquer comme payée')
    icon = <CalendarCheck className="w-5 h-5 text-tone-good" />
    valid = !!paidAt
    body = (
      <label className="flex flex-col gap-1">
        <span className="label-caps">{t('Date du paiement')}</span>
        <input type="date" value={paidAt} max={TODAY} onChange={(e) => setPaidAt(e.target.value)} className="form-input" required />
      </label>
    )
  } else {
    title = t('Changer le statut')
    icon = null
  }

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="status-dialog-title" onClick={(e) => e.stopPropagation()}>
      <div className="absolute inset-0 bg-black/30" onClick={onCancel} />
      <form
        className="relative w-full sm:max-w-md bg-white rounded-t-xl sm:rounded-xl shadow-float p-5 menu-in max-h-[92vh] overflow-y-auto"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!valid || busy) return
          setBusy(true)
          try {
            await onConfirm({ reason: reason || undefined, comment: comment.trim() || undefined, paidAt: status === 'Payé' ? paidAt : undefined })
          } finally {
            setBusy(false)
          }
        }}
      >
        <header className="flex items-start gap-3">
          {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
          <div className="min-w-0 flex-1">
            <h3 id="status-dialog-title" className="text-md font-semibold text-ink">
              {title}
            </h3>
            <p className="text-xs text-ink-mute mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="tnum">{which}</span>
              <span aria-hidden>→</span>
              <StatusBadge status={status} />
            </p>
          </div>
          <button type="button" onClick={onCancel} aria-label={t('Fermer')} className="p-1 -mr-1 rounded-md text-ink-mute hover:bg-sand">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="mt-4">{body}</div>
        {stops && (
          <Notice tone="info" className="mt-4">
            {t('Les relances automatiques (courriel et texto) seront arrêtées.')}
          </Notice>
        )}
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
            {t('Annuler')}
          </button>
          <button type="submit" disabled={!valid || busy} className={cn('btn btn-sm', status === 'Refusé' ? 'bg-tone-critical text-white hover:opacity-90' : 'btn-primary', !valid && 'opacity-50 cursor-not-allowed')}>
            {status === 'Refusé' ? t('Marquer refusée') : status === 'Signé' ? t('Confirmer l’acceptation') : status === 'Payé' ? t('Marquer payée') : t('Confirmer')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/**
 * Status-change flow for any screen. `change()` resolves `true` once the status is applied,
 * `false` when cancelled, not allowed, or nothing to change. Render `dialog` somewhere in the tree.
 */
export function useChangeStatus({ via, silent }: { via?: StatusChange['via']; silent?: boolean } = {}) {
  const { user, can } = useAuth()
  const canChange = can('quotes.status')
  const [pending, setPending] = useState<{ ids: string[]; status: string; resolve: (ok: boolean) => void } | null>(null)

  /** Applies the change; resolves true when at least one quote changed. */
  const apply = async (ids: string[], status: string, d: StatusDetails): Promise<boolean> => {
    let done = ids
    if (API_MODE) {
      // One request per quote; the server refuses e.g. accepting a quote that is already closed.
      done = []
      const failures: string[] = []
      for (const id of ids) {
        try {
          await apiChangeStatus(id, status, { reason: d.reason, comment: d.comment })
          done.push(id)
          // Accepted at the office: POST /accept takes no body, so the optional note is kept as an internal note.
          if (status === 'Signé' && d.comment) {
            try {
              await createNote('quote', id, d.comment)
            } catch (e) {
              failures.push(`${quoteById(id)?.no ?? ''} : ${t('note non enregistrée')} · ${errorMessage(e)}`)
            }
          }
        } catch (e) {
          failures.push(`${quoteById(id)?.no ?? ''} : ${errorMessage(e)}`)
        }
      }
      if (failures.length) toast(failures.length > 1 ? t('{n} soumissions non modifiées — {first}', { n: failures.length, first: failures[0] }) : failures[0])
      if (!done.length) return false
    } else ids.forEach((id) => changeQuoteStatus(id, status, { ...d, by: user?.name, via }))
    if (silent) return true
    const stops = STATUS_DEFS.find((s) => s.name === status)?.stopsFollowUps
    const what = done.length > 1 ? t('{n} soumissions → {status}', { n: done.length, status: t(status) }) : t('{no} → {status}', { no: quoteById(done[0])?.no ?? '', status: t(status) })
    toast(stops ? t('{what} · relances arrêtées', { what }) : what)
    return true
  }

  const change = (idOrIds: string | string[], status: string) =>
    new Promise<boolean>((resolve) => {
      if (!canChange) {
        toast(t("Votre rôle ne permet pas de changer le statut d'une soumission."))
        return resolve(false)
      }
      const all = Array.isArray(idOrIds) ? idOrIds : [idOrIds]
      // Old imported quotes keep their status (view and download only).
      const legacy = all.filter((id) => quoteById(id)?.legacy).length
      if (legacy) toast(t(legacy > 1 ? '{n} anciennes soumissions ignorées : consultation seulement.' : 'Ancienne soumission : consultation et téléchargement seulement.', { n: legacy }))
      const ids = all.filter((id) => {
        const q = quoteById(id)
        return q && !q.legacy && q.status !== status
      })
      if (!ids.length) return resolve(false)
      if (API_MODE && !PICKABLE_STATUSES.includes(status)) {
        toast(t('Ce statut ne peut pas être choisi manuellement.'))
        return resolve(false)
      }
      // QA #71: a signed quote does not go back to an open status; a new version is made instead.
      const locked = ids.filter((id) => !canSetStatus(quoteById(id), status))
      if (locked.length) {
        toast(locked.length > 1 ? t('{n} soumissions signées ignorées : une soumission signée ne revient pas en arrière. Créez une nouvelle version.', { n: locked.length }) : t('Une soumission signée ne revient pas en arrière. Créez une nouvelle version.'))
        ids.splice(0, ids.length, ...ids.filter((id) => !locked.includes(id)))
        if (!ids.length) return resolve(false)
      }
      if (STATUSES_WITH_DIALOG.includes(status)) setPending({ ids, status, resolve })
      else void apply(ids, status, {}).then(resolve)
    })

  const dialog = pending ? (
    <ChangeStatusDialog
      key={pending.ids.join(',') + pending.status}
      ids={pending.ids}
      status={pending.status}
      onConfirm={async (d) => {
        const ok = await apply(pending.ids, pending.status, d)
        pending.resolve(ok)
        setPending(null)
      }}
      onCancel={() => {
        pending.resolve(false)
        setPending(null)
      }}
    />
  ) : null

  return { change, dialog, canChange, pending: !!pending }
}
