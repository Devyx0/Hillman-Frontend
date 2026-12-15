/**
 * Paramètres → Statuts → Statuts de soumission, with the backend: each company's names, colours and order of the
 * system's statuses, and which ones stop the automatic follow-ups (GET / PUT /companies/:id/quote-statuses). The list
 * is fixed (no status added or deleted). Signé, Refusé, Terminé and Payé always stop the follow-ups. Saving: admin of
 * the company.
 */
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ListOrdered, LoaderCircle, Lock } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import type { ApiQuoteStatusSetting, QuoteStatus } from '../../../api/types'
import { STATUS_FR } from '../../../api/mappers'
import { Badge, Card } from '../../../components/ui'
import { ColorWheel } from '../../../components/ColorWheel'
import { Dropdown } from '../../../components/dropdown'
import { ErrorState, Loading } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import { setCompanyQuoteStatuses } from '../../../data/quote-statuses'
import { invalidateLists } from '../../../data/remote-list'
import { COMPANIES, type CompanyId } from '../../../data/mock'
import { toast } from '../../../lib/toast'
import { t } from '../../../i18n'
import { logChange } from './data'
import { Toggle, useScopeCompany } from './shared'

type Row = { key: QuoteStatus; label: string; color: string; stops: boolean; closed: boolean; count: number }

const toRows = (list: ApiQuoteStatusSetting[]): Row[] =>
  [...list]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((s) => ({ key: s.key, label: s.label, color: s.color.toLowerCase(), stops: s.stops_follow_ups, closed: s.is_closed, count: s.quote_count }))
const comparable = (rows: Row[]) => JSON.stringify(rows.map((r) => [r.key, r.label.trim(), r.color.toLowerCase(), r.stops]))
/** Name shown in the field: a status not renamed follows the UI language. */
const shown = (r: Row) => (r.label === STATUS_FR[r.key] ? t(r.label) : r.label)

type Load = { company: CompanyId; status: 'loading' } | { company: CompanyId; status: 'error'; error: string } | { company: CompanyId; status: 'ready'; saved: Row[] }

export function ApiQuoteStatusesCard({ me }: { me: string }) {
  const companies = COMPANIES.filter((c) => roleIn(c.id) && companyUuid(c.id))
  const [scope, setScope, locked] = useScopeCompany(companies[0]?.id ?? 'toit')
  const company: CompanyId | undefined = companies.some((c) => c.id === scope) ? scope : companies[0]?.id
  const isAdmin = !!company && roleIn(company) === 'admin'
  const [load, setLoad] = useState<Load | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!company) return
    const id = companyUuid(company)
    if (!id) return
    let live = true
    setLoad({ company, status: 'loading' })
    api.listQuoteStatuses(id).then(
      (list) => {
        if (!live) return
        const saved = toRows(list)
        setLoad({ company, status: 'ready', saved })
        setRows(saved)
        setCompanyQuoteStatuses(company, list)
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

  const save = async () => {
    if (!company || busy) return
    if (rows.some((r) => !r.label.trim())) return toast(t('Donnez un nom à chaque statut'))
    const names = rows.map((r) => r.label.trim().toLowerCase())
    if (new Set(names).size !== names.length) return toast(t('Deux statuts portent le même nom'))
    setBusy(true)
    try {
      const list = await api.saveQuoteStatuses(
        companyUuid(company)!,
        rows.map((r) => ({ key: r.key, label: r.label.trim(), color: r.color.toLowerCase(), stops_follow_ups: r.closed || r.stops })),
      )
      const saved = toRows(list)
      setLoad({ company, status: 'ready', saved })
      setRows(saved)
      // Every badge, menu and filter shows them at once.
      setCompanyQuoteStatuses(company, list)
      invalidateLists('quotes')
      logChange(me, 'parametres', 'A modifié les statuts de soumission', {})
      toast(t('Statuts enregistrés'))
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
    <Card title={t('Statuts de soumission')} icon={ListOrdered} pad={false}>
      <div className="px-5 pt-3 flex flex-wrap items-start gap-3">
        <p className="text-xs text-ink-mute flex-1 min-w-[14rem]">
          {t('Nom, couleur et ordre des statuts de la compagnie. Une soumission qui passe à un statut qui arrête les relances n’en reçoit plus. La liste des statuts est fixée par le système.')}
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
              <li key={r.key} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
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
                {isAdmin ? (
                  <ColorWheel value={r.color} onChange={(color) => patch(i, { color })} label={t('Couleur de « {name} »', { name: shown(r) })} />
                ) : (
                  <span className="w-5 h-5 rounded-full shrink-0" style={{ background: r.color }} aria-hidden />
                )}
                <input
                  className="form-input h-8 flex-1 min-w-[8rem]"
                  value={r.label === STATUS_FR[r.key] ? t(r.label) : r.label}
                  maxLength={60}
                  disabled={!isAdmin}
                  // A built-in name typed back as shown keeps the French one (it then follows the language).
                  onChange={(e) => patch(i, { label: e.target.value === t(STATUS_FR[r.key]) ? STATUS_FR[r.key] : e.target.value })}
                  aria-label={t('Nom affiché')}
                />
                <Badge color={r.color} dot className="hidden sm:inline-flex">
                  {shown(r).trim() || '—'}
                </Badge>
                <span className="text-2xs text-ink-mute tnum w-20 text-right shrink-0">{t('{n} soumissions', { n: r.count })}</span>
                <label className="flex items-center gap-2 text-xs text-ink-mute ml-auto" title={r.closed ? t('Ce statut arrête toujours les relances.') : t('Arrête les relances automatiques')}>
                  <span className="hidden md:inline">{t('Arrête les relances')}</span>
                  {r.closed ? (
                    <span className="inline-flex items-center gap-1">
                      <Toggle on disabled onChange={() => undefined} label={t('Arrête les relances automatiques')} />
                      <Lock className="w-3.5 h-3.5 text-ink-faint" />
                    </span>
                  ) : (
                    <Toggle on={r.stops} disabled={!isAdmin} onChange={(v) => patch(i, { stops: v })} label={t('Arrête les relances automatiques')} />
                  )}
                </label>
              </li>
            ))}
          </ul>
          {isAdmin ? (
            <div className="flex justify-end gap-2 p-3 border-t border-hairline">
              <button className="btn btn-sm btn-ghost" disabled={!dirty || busy} onClick={() => setRows(ready.saved)}>
                {t('Annuler')}
              </button>
              <button className="btn btn-sm btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
                {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {t('Enregistrer')}
              </button>
            </div>
          ) : (
            <p className="px-5 py-3 border-t border-hairline text-xs text-ink-mute">{t('Seul un administrateur de la compagnie peut modifier les statuts.')}</p>
          )}
        </>
      )}
    </Card>
  )
}
