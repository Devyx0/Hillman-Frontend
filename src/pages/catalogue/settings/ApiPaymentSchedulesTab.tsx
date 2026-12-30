/**
 * Paramètres › Calendriers de paiement with the backend (audit #44): GET / POST /companies/:id/payment-schedules,
 * PATCH / DELETE /payment-schedules/:id. Steps add up to 100 %; one default per company (given to new quotes).
 * A quote keeps the copy taken when the schedule was chosen.
 */
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, CalendarClock, LoaderCircle, Plus, Star, Trash2 } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import type { ApiPaymentSchedule } from '../../../api/types'
import { Card, CompanyBadge, Field } from '../../../components/ui'
import { ErrorState, Loading, Notice, confirmAction } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import type { CompanyId } from '../../../data/mock'
import { toast } from '../../../lib/toast'
import { cn, money, pct } from '../../../lib/utils'
import { getLang, t } from '../../../i18n'
import { CompanySelect, Intro, useScopeCompany } from './shared'

type Step = { label: string; percent: string }
type Draft = { id: string | null; name: string; steps: Step[]; is_default: boolean; is_active: boolean }
const toDraft = (s: ApiPaymentSchedule): Draft => ({ id: s.id, name: s.name, steps: s.steps.map((x) => ({ label: x.label, percent: String(Number(x.percent)) })), is_default: s.is_default, is_active: s.is_active })
const sum = (steps: Step[]) => steps.reduce((n, s) => n + (Number(s.percent.replace(',', '.')) || 0), 0)
const stepsValid = (steps: Step[]) => steps.length > 0 && Math.abs(sum(steps) - 100) < 0.001 && steps.every((s) => s.label.trim() && Number(s.percent.replace(',', '.')) > 0)

/**
 * QA #37: stage names are printed as typed on the client's quote, PDF and page, which are in French. The pre-filled
 * names are French whatever the screen language (they used to follow it, so « End of the work » reached French PDFs).
 */
const DOC_LABEL = { end: 'Fin des travaux', step: 'Nouvelle étape' }

export function ApiPaymentSchedulesTab() {
  const [company, setCompany, locked] = useScopeCompany()
  const uuid = companyUuid(company)
  const canEdit = roleIn(company) === 'admin'
  const [list, setList] = useState<ApiPaymentSchedule[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!uuid) return
    let live = true
    setList(null)
    setError(null)
    api.listPaymentSchedules(uuid).then(
      (l) => {
        if (!live) return
        setList(l)
        const pick = l.find((x) => x.is_default) ?? l[0]
        setDraft(pick ? toDraft(pick) : null)
      },
      (e) => live && setError(errorMessage(e)),
    )
    return () => {
      live = false
    }
  }, [uuid, attempt])

  const saved = draft?.id ? list?.find((x) => x.id === draft.id) : undefined
  const dirty = !!draft && (draft.id === null || JSON.stringify(draft) !== JSON.stringify(saved ? toDraft(saved) : null))
  const valid = !!draft && !!draft.name.trim() && stepsValid(draft.steps)
  const total = draft ? sum(draft.steps) : 0
  const example = 20000

  const leave = async () => !dirty || (await confirmAction({ title: t('Abandonner les modifications?') }))
  const switchCompany = async (c: CompanyId) => {
    if (c === company || !(await leave())) return
    setCompany(c)
  }
  const select = async (s: ApiPaymentSchedule) => {
    if (s.id === draft?.id || !(await leave())) return
    setDraft(toDraft(s))
  }
  const addSchedule = async () => {
    if (!(await leave())) return
    setDraft({ id: null, name: '', steps: [{ label: DOC_LABEL.end, percent: '100' }], is_default: !list?.length, is_active: true })
  }
  const setSteps = (fn: (l: Step[]) => Step[]) => setDraft((d) => (d ? { ...d, steps: fn(d.steps) } : d))
  const patch = (i: number, p: Partial<Step>) => setSteps((l) => l.map((s, k) => (k === i ? { ...s, ...p } : s)))
  const move = (i: number, dir: number) =>
    setSteps((l) => {
      const j = i + dir
      if (j < 0 || j >= l.length) return l
      const next = [...l]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })

  const save = async () => {
    if (!draft || !uuid || !valid) return
    setBusy(true)
    const body = { name: draft.name.trim(), steps: draft.steps.map((s) => ({ label: s.label.trim(), percent: s.percent.replace(',', '.') })), is_default: draft.is_default, is_active: draft.is_active }
    try {
      const s = draft.id ? await api.updatePaymentSchedule(draft.id, body) : await api.createPaymentSchedule(uuid, body)
      // Choosing a default unsets the previous one: read the list again.
      const l = await api.listPaymentSchedules(uuid)
      setList(l)
      setDraft(toDraft(l.find((x) => x.id === s.id) ?? s))
      toast(t('Calendrier de paiement enregistré'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!draft) return
    if (!draft.id) {
      const pick = list?.find((x) => x.is_default) ?? list?.[0]
      return setDraft(pick ? toDraft(pick) : null)
    }
    if (!(await confirmAction({ title: t('Supprimer le calendrier « {name} »?', { name: draft.name }), body: t('Les soumissions qui l’ont déjà gardent leur copie.'), confirmLabel: t('Supprimer'), danger: true }))) return
    setBusy(true)
    try {
      await api.deletePaymentSchedule(draft.id)
      const l = list!.filter((x) => x.id !== draft.id)
      setList(l)
      const pick = l.find((x) => x.is_default) ?? l[0]
      setDraft(pick ? toDraft(pick) : null)
      toast(t('Calendrier supprimé'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {!locked && (
          <Field label={t('Compagnie')}>
            <CompanySelect value={company} onChange={switchCompany} />
          </Field>
        )}
        <Intro>{t('Calendriers offerts sur les soumissions de la compagnie. Celui par défaut s’applique aux nouvelles soumissions; le représentant peut en choisir un autre sur la soumission (onglet Prix).')}</Intro>
      </div>
      {!canEdit && <Notice tone="info">{t('Lecture seule : seul un administrateur de la compagnie peut modifier ses paramètres.')}</Notice>}
      {error ? (
        <ErrorState onRetry={() => setAttempt((n) => n + 1)}>{error}</ErrorState>
      ) : list === null ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('Calendriers de paiement')}>
            {list.map((x) => (
              <button key={x.id} role="tab" aria-selected={x.id === draft?.id} onClick={() => void select(x)} className={cn('h-8 px-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5', x.id === draft?.id ? 'bg-ink text-white border-ink' : 'bg-white border-hairline-strong text-ink-secondary hover:bg-sand', !x.is_active && 'opacity-60')}>
                {x.is_default && <Star className="w-3 h-3 fill-current" />}
                {x.name}
              </button>
            ))}
            {draft && draft.id === null && <span className="h-8 px-3 rounded-full text-xs font-semibold border bg-ink text-white border-ink inline-flex items-center">{draft.name || t('Nouveau calendrier')}</span>}
            {canEdit && draft?.id !== null && (
              <button className="btn btn-xs btn-ghost" onClick={() => void addSchedule()}>
                <Plus className="w-3.5 h-3.5" />
                {t('Ajouter un calendrier de paiement')}
              </button>
            )}
          </div>
          {!draft ? (
            <Notice tone="info">{t('Aucun calendrier pour cette compagnie.')}</Notice>
          ) : (
            <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
              <Card title={t('Étapes de paiement')} icon={CalendarClock} pad={false}>
                {getLang() !== 'fr' && <p className="px-4 pt-3 text-xs text-ink-mute">{t('Les noms des étapes sont imprimés tels quels sur les documents des clients : écrivez-les en français.')}</p>}
                <div className="flex flex-wrap items-end gap-3 px-4 py-3 border-b border-hairline">
                  <Field label={t('Nom du calendrier')} className="flex-1 min-w-[200px]">
                    <input className="form-input h-9" value={draft.name} maxLength={100} disabled={!canEdit} placeholder={t('ex. 30 / 70')} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                  </Field>
                  <label className="flex items-center gap-2 text-sm h-9">
                    <input type="checkbox" checked={draft.is_default} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, is_default: e.target.checked })} className="w-4 h-4 accent-[var(--color-primary)]" />
                    {t('Par défaut pour les nouvelles soumissions')}
                  </label>
                  <label className="flex items-center gap-2 text-sm h-9">
                    <input type="checkbox" checked={draft.is_active} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} className="w-4 h-4 accent-[var(--color-primary)]" />
                    {t('Actif')}
                  </label>
                  {canEdit && (
                    <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void remove()}>
                      <Trash2 className="w-4 h-4" />
                      {draft.id ? t('Supprimer') : t('Annuler')}
                    </button>
                  )}
                </div>
                <ul className="divide-y divide-hairline">
                  {draft.steps.map((s, i) => (
                    <li key={i} className="flex items-center gap-2 px-4 py-2.5">
                      <span className="flex flex-col">
                        <button aria-label={t('Monter')} disabled={!canEdit || i === 0} onClick={() => move(i, -1)} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button aria-label={t('Descendre')} disabled={!canEdit || i === draft.steps.length - 1} onClick={() => move(i, 1)} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </span>
                      <input className="form-input h-8 flex-1 min-w-0" value={s.label} maxLength={100} disabled={!canEdit} onChange={(e) => patch(i, { label: e.target.value })} aria-label={t("Nom de l'étape")} />
                      <label className="flex items-center gap-1 text-sm">
                        <input className="form-input h-8 w-16 text-right tnum" inputMode="decimal" value={s.percent} disabled={!canEdit} onChange={(e) => patch(i, { percent: e.target.value.replace(/[^\d.,]/g, '') })} aria-label={t('Pourcentage')} />%
                      </label>
                      <button className="p-1.5 rounded-md hover:bg-tone-critical-soft hover:text-tone-critical-ink" aria-label={t('Retirer')} disabled={!canEdit || draft.steps.length <= 1} onClick={() => setSteps((l) => l.filter((_, k) => k !== i))}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-2 p-3 border-t border-hairline bg-sand/40">
                  {canEdit && (
                    <button className="btn btn-sm btn-secondary" onClick={() => setSteps((l) => [...l, { label: DOC_LABEL.step, percent: String(Math.max(0, Math.round((100 - total) * 100) / 100)) }])}>
                      <Plus className="w-4 h-4" />
                      {t('Étape')}
                    </button>
                  )}
                  <span className={cn('ml-auto text-sm font-semibold tnum', stepsValid(draft.steps) ? 'text-tone-good-ink' : 'text-tone-critical-ink')}>{t('Total : {n}', { n: pct(total, 1) })}</span>
                </div>
                {!valid && dirty && (
                  <div className="px-4 pb-3 bg-sand/40">
                    <Notice tone="critical">{Math.abs(total - 100) >= 0.001 ? t('Le total doit faire 100 % (actuellement {n}).', { n: pct(total, 1) }) : t('Chaque calendrier doit avoir un nom, et chaque étape un nom et un pourcentage, pour un total de 100 %.')}</Notice>
                  </div>
                )}
                {canEdit && (
                  <div className="flex justify-end gap-2 p-3 border-t border-hairline">
                    <button className="btn btn-sm btn-ghost" disabled={!dirty || busy} onClick={() => (draft.id && saved ? setDraft(toDraft(saved)) : void remove())}>
                      {t('Annuler')}
                    </button>
                    <button className="btn btn-sm btn-primary" disabled={!dirty || !valid || busy} onClick={() => void save()}>
                      {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
                      {t('Enregistrer')}
                    </button>
                  </div>
                )}
              </Card>
              <Card title={t('Exemple sur {n}', { n: money(example, false) })}>
                <div className="space-y-2">
                  <div className="flex h-3 rounded-full overflow-hidden bg-sand">
                    {draft.steps.map((s, i) => (
                      <span key={i} className={cn('h-full', `bg-data-${(i % 10) + 1}-ink`)} style={{ width: `${Math.min(100, Number(s.percent.replace(',', '.')) || 0)}%` }} />
                    ))}
                  </div>
                  <ul className="space-y-1.5 text-sm">
                    {draft.steps.map((s, i) => {
                      const p = Number(s.percent.replace(',', '.')) || 0
                      return (
                        <li key={i} className="flex items-center gap-2">
                          <span className={cn('w-2.5 h-2.5 rounded-sm shrink-0', `bg-data-${(i % 10) + 1}-ink`)} />
                          <span className="flex-1 truncate text-ink-secondary">{s.label}</span>
                          <span className="tnum text-ink-mute">{pct(p)}</span>
                          <span className="tnum font-semibold w-20 text-right">{money((example * p) / 100, false)}</span>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="text-2xs text-ink-mute pt-1">
                    <CompanyBadge id={company} /> {t('Réparti sur le total taxes incluses de la soumission.')}
                  </p>
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  )
}
