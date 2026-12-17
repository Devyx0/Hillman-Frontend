/**
 * Paramètres → Statuts → Raisons de refus, with the backend (GET / PUT /companies/:id/refusal-reasons). The built-in
 * reasons can be renamed, reordered or turned off (never removed); the company adds its own, which can be removed.
 * At least one reason stays on (the client must be able to refuse). Saving: admin of the company.
 */
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, CircleSlash, LoaderCircle, Lock, Plus, Trash2 } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import { REFUSAL_FR } from '../../../api/mappers'
import type { ApiRefusalReason, RefusalReason } from '../../../api/types'
import { Card } from '../../../components/ui'
import { Dropdown } from '../../../components/dropdown'
import { ErrorState, Loading } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import { setRefusalReasons } from '../../../data/refusal-reasons'
import { COMPANIES, type CompanyId } from '../../../data/mock'
import { toast } from '../../../lib/toast'
import { cn } from '../../../lib/utils'
import { t } from '../../../i18n'
import { logChange } from './data'
import { Toggle, useScopeCompany } from './shared'

/** `key` is missing on a reason added here and not saved yet; `tmp` keeps React's row identity. */
type Row = { key?: string; tmp: string; label: string; active: boolean; system: boolean }

const toRows = (list: ApiRefusalReason[]): Row[] =>
  [...list].sort((a, b) => a.sort_order - b.sort_order).map((r) => ({ key: r.key, tmp: r.key, label: r.label, active: r.is_active, system: r.is_system }))
const comparable = (rows: Row[]) => JSON.stringify(rows.map((r) => [r.key ?? '', r.label.trim(), r.active]))
/** A built-in reason still named as the system names it follows the UI language. */
const builtIn = (r: Row) => (r.system && r.key ? REFUSAL_FR[r.key as RefusalReason] : undefined)
const shown = (r: Row) => (builtIn(r) && r.label === builtIn(r) ? t(r.label) : r.label)

type Load = { company: CompanyId; status: 'loading' } | { company: CompanyId; status: 'error'; error: string } | { company: CompanyId; status: 'ready'; saved: Row[] }

export function ApiRefusalReasonsCard({ me }: { me: string }) {
  const companies = COMPANIES.filter((c) => roleIn(c.id) && companyUuid(c.id))
  const [scope, setScope, locked] = useScopeCompany(companies[0]?.id ?? 'toit')
  const company: CompanyId | undefined = companies.some((c) => c.id === scope) ? scope : companies[0]?.id
  const isAdmin = !!company && roleIn(company) === 'admin'
  const [load, setLoad] = useState<Load | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [draft, setDraft] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!company) return
    const id = companyUuid(company)
    if (!id) return
    let live = true
    setLoad({ company, status: 'loading' })
    api.listRefusalReasons(id).then(
      (list) => {
        if (!live) return
        const saved = toRows(list)
        setLoad({ company, status: 'ready', saved })
        setRows(saved)
        setRefusalReasons(id, list)
      },
      (e) => live && setLoad({ company, status: 'error', error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [company, attempt])

  const ready = load?.status === 'ready' && load.company === company ? load : null
  const dirty = !!ready && comparable(rows) !== comparable(ready.saved)

  const patch = (i: number, p: Partial<Row>) => setRows((l) => l.map((r, k) => (k === i ? { ...r, ...p } : r)))
  const move = (i: number, dir: number) =>
    setRows((l) => {
      const j = i + dir
      if (j < 0 || j >= l.length) return l
      const next = [...l]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  const add = () => {
    const label = draft.trim()
    if (!label) return
    if (rows.some((r) => shown(r).trim().toLowerCase() === label.toLowerCase())) return toast(t('Cette raison existe déjà'))
    if (rows.length >= 30) return toast(t('30 raisons au maximum'))
    // New reasons go before « Autre » when it is last.
    const other = rows.findIndex((r) => r.key === 'other')
    const at = other >= 0 && other === rows.length - 1 ? other : rows.length
    const row: Row = { tmp: `new-${Date.now()}`, label, active: true, system: false }
    setRows((l) => [...l.slice(0, at), row, ...l.slice(at)])
    setDraft('')
  }

  const save = async () => {
    if (!company || busy) return
    if (rows.some((r) => !r.label.trim())) return toast(t('Donnez un nom à chaque raison'))
    const names = rows.map((r) => r.label.trim().toLowerCase())
    if (new Set(names).size !== names.length) return toast(t('Deux raisons portent le même nom'))
    if (!rows.some((r) => r.active)) return toast(t('Gardez au moins une raison active : le client doit pouvoir refuser.'))
    setBusy(true)
    try {
      const id = companyUuid(company)!
      const list = await api.saveRefusalReasons(id, rows.map((r) => ({ ...(r.key ? { key: r.key } : {}), label: r.label.trim(), active: r.active })))
      const saved = toRows(list)
      setLoad({ company, status: 'ready', saved })
      setRows(saved)
      // The refusal dialogs and the quote rows use the new names at once.
      setRefusalReasons(id, list)
      logChange(me, 'parametres', 'A modifié les raisons de refus', {})
      toast(t('Raisons de refus enregistrées'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (c: CompanyId) => {
    if (dirty && !window.confirm(t('Abandonner les changements non enregistrés?'))) return
    setScope(c)
  }

  return (
    <Card title={t('Raisons de refus')} icon={CircleSlash} pad={false}>
      <div className="px-5 pt-3 flex flex-wrap items-start gap-3">
        <p className="text-xs text-ink-mute flex-1 min-w-[12rem]">
          {t('Demandées quand une soumission est refusée (au bureau ou par le client). Les raisons du système se renomment ou se désactivent; ajoutez les vôtres.')}
        </p>
        {companies.length > 1 && !locked && (
          <Dropdown className="form-input h-8 text-xs w-auto" value={company} onChange={(e) => switchTo(e.target.value as CompanyId)} aria-label={t('Compagnie')}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Dropdown>
        )}
      </div>
      {(!load || load.status === 'loading' || load.company !== company) && <Loading />}
      {load?.status === 'error' && load.company === company && <ErrorState onRetry={() => setAttempt((n) => n + 1)}>{load.error}</ErrorState>}
      {ready && (
        <>
          <ul className="divide-y divide-hairline mt-2">
            {rows.map((r, i) => (
              <li key={r.tmp} className={cn('flex items-center gap-2 px-4 py-2', !r.active && 'opacity-60')}>
                {isAdmin && (
                  <span className="flex flex-col">
                    <button aria-label={t('Monter')} onClick={() => move(i, -1)} disabled={i === 0} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button aria-label={t('Descendre')} onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
                <input
                  className="form-input h-8 flex-1 min-w-0"
                  value={shown(r)}
                  maxLength={80}
                  disabled={!isAdmin}
                  // A built-in name typed back as shown keeps the French one (it then follows the language).
                  onChange={(e) => patch(i, { label: builtIn(r) && e.target.value === t(builtIn(r)!) ? builtIn(r)! : e.target.value })}
                  aria-label={t('Nom affiché')}
                />
                <Toggle on={r.active} disabled={!isAdmin} onChange={(v) => patch(i, { active: v })} label={t('Proposée')} />
                {r.system ? (
                  <span className="w-7 flex justify-center" title={t('Raison du système : elle se désactive, sans se supprimer.')}>
                    <Lock className="w-3.5 h-3.5 text-ink-faint" aria-label={t('Raison du système')} />
                  </span>
                ) : isAdmin ? (
                  <button
                    className="p-1.5 rounded-md text-ink-faint hover:text-tone-critical-ink hover:bg-tone-critical-soft"
                    // Removing a saved reason turns it off on the server (refused quotes keep it).
                    onClick={() => setRows((l) => l.filter((_, k) => k !== i))}
                    aria-label={t('Retirer « {r} »', { r: r.label })}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <span className="w-7" />
                )}
              </li>
            ))}
          </ul>
          {isAdmin ? (
            <>
              <form
                className="flex gap-2 px-4 py-3 border-t border-hairline"
                onSubmit={(e) => {
                  e.preventDefault()
                  add()
                }}
              >
                <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} placeholder={t('Nouvelle raison…')} className="form-input h-9 flex-1 min-w-0" aria-label={t('Nouvelle raison')} />
                <button className="btn btn-md btn-secondary" disabled={!draft.trim()} aria-label={t('Ajouter')}>
                  <Plus className="w-4 h-4" />
                </button>
              </form>
              <div className="flex justify-end gap-2 p-3 border-t border-hairline">
                <button className="btn btn-sm btn-ghost" disabled={!dirty || busy} onClick={() => setRows(ready.saved)}>
                  {t('Annuler')}
                </button>
                <button className="btn btn-sm btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
                  {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {t('Enregistrer')}
                </button>
              </div>
            </>
          ) : (
            <p className="px-5 py-3 border-t border-hairline text-xs text-ink-mute">{t('Seul un administrateur de la compagnie peut modifier les raisons.')}</p>
          )}
        </>
      )}
    </Card>
  )
}
