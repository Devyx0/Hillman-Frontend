/**
 * Paramètres → Statuts → Étapes de lead, with the backend: each company's own list (GET / PUT
 * /companies/:id/lead-stages, DELETE /companies/:id/lead-stages/:key?move_to=). Name, colour and order of every stage;
 * the company adds stages of its own and deletes them (their leads move to another worked stage first). The built-in
 * stages are never deleted; the five that follow the lead's quotes cannot be set by hand. Saving: admin of the company.
 */
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Funnel, LoaderCircle, Lock, Plus, Trash2 } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import type { ApiLeadStage, LeadStage } from '../../../api/types'
import { STAGE_FR } from '../../../api/mappers'
import { Badge, Card } from '../../../components/ui'
import { ColorWheel } from '../../../components/ColorWheel'
import { Dropdown } from '../../../components/dropdown'
import { ErrorState, Loading } from '../../../components/states'
import { companyUuid, roleIn } from '../../../data/api-sync'
import { invalidateLists } from '../../../data/remote-list'
import { setCompanyStages } from '../../../data/lead-stages'
import { COMPANIES, type CompanyId } from '../../../data/mock'
import { toast } from '../../../lib/toast'
import { cn } from '../../../lib/utils'
import { t } from '../../../i18n'
import { logChange } from './data'
import { Modal, useScopeCompany } from './shared'

/** Built-in stages that follow the lead's quotes (set by the server, never by hand). */
const QUOTE_STAGE_KEYS = ['quote_created', 'quote_sent', 'follow_up_required', 'signed', 'refused']
const NEW_COLOR = '#78716c'

/** A row being edited; `tmp` identifies a stage added here and not saved yet (no key). */
type Row = { key?: string; tmp?: string; label: string; color: string; is_system: boolean; lead_count: number }

const toRows = (stages: ApiLeadStage[]): Row[] => stages.map((s) => ({ key: s.key, label: s.label, color: s.color.toLowerCase(), is_system: s.is_system, lead_count: s.lead_count }))
const idOf = (r: Row) => r.key ?? r.tmp!
/** The French name of a built-in stage when it was not renamed. */
const builtInFr = (r: Row) => (r.is_system && r.key && STAGE_FR[r.key as LeadStage] === r.label ? r.label : undefined)
const comparable = (rows: Row[]) => JSON.stringify(rows.map((r) => [r.key ?? null, r.label.trim(), r.color.toLowerCase()]))

type Load = { company: CompanyId; status: 'loading' } | { company: CompanyId; status: 'error'; error: string } | { company: CompanyId; status: 'ready'; saved: Row[] }

export function ApiLeadStagesCard({ me }: { me: string }) {
  const companies = COMPANIES.filter((c) => roleIn(c.id) && companyUuid(c.id))
  const [scope, setScope, locked] = useScopeCompany(companies[0]?.id ?? 'toit')
  const company: CompanyId | undefined = companies.some((c) => c.id === scope) ? scope : companies[0]?.id
  const isAdmin = !!company && roleIn(company) === 'admin'
  const [load, setLoad] = useState<Load | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [attempt, setAttempt] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  /** Stage being deleted while it has leads: where they go. */
  const [removing, setRemoving] = useState<{ row: Row; moveTo: string } | null>(null)

  useEffect(() => {
    if (!company) return
    const id = companyUuid(company)
    if (!id) return
    let live = true
    setLoad({ company, status: 'loading' })
    api.listLeadStages(id).then(
      (stages) => {
        if (!live) return
        const saved = toRows(stages)
        setLoad({ company, status: 'ready', saved })
        setRows(saved)
        setCompanyStages(company, stages)
      },
      (e) => live && setLoad({ company, status: 'error', error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [company, attempt])

  const ready = load?.status === 'ready' && load.company === company ? load : null
  const dirty = !!ready && comparable(rows) !== comparable(ready.saved)

  const applySaved = (stages: ApiLeadStage[]) => {
    const saved = toRows(stages)
    setLoad({ company: company!, status: 'ready', saved })
    setRows(saved)
    // The board, the list and the lead's menu show them at once; lead lists and counts are read again.
    setCompanyStages(company!, stages)
    invalidateLists('leads')
  }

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
    if (rows.some((r) => r.label.trim().toLowerCase() === label.toLowerCase())) return toast(t('Cette étape existe déjà'))
    setRows((l) => [...l, { tmp: `new-${Date.now()}`, label, color: NEW_COLOR, is_system: false, lead_count: 0 }])
    setDraft('')
  }

  const save = async () => {
    if (!company || busy) return
    if (rows.some((r) => !r.label.trim())) return toast(t('Donnez un nom à chaque étape'))
    const names = rows.map((r) => r.label.trim().toLowerCase())
    if (new Set(names).size !== names.length) return toast(t('Deux étapes portent le même nom'))
    setBusy(true)
    try {
      const stages = await api.saveLeadStages(
        companyUuid(company)!,
        rows.map((r) => ({ ...(r.key ? { key: r.key } : {}), label: r.label.trim(), color: r.color.toLowerCase() })),
      )
      applySaved(stages)
      logChange(me, 'parametres', 'A modifié les étapes de lead', {})
      toast(t('Étapes enregistrées'))
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  /** Worked stages a deleted stage's leads may go to (not the quote stages, not itself, already saved). */
  const targetsFor = (row: Row) => (ready?.saved ?? []).filter((r) => r.key && r.key !== row.key && !QUOTE_STAGE_KEYS.includes(r.key))

  const remove = async (row: Row, moveTo?: string) => {
    if (!company || busy) return
    // Not saved yet: just drop it.
    if (!row.key) return setRows((l) => l.filter((r) => idOf(r) !== idOf(row)))
    // Deleting saves the server's list: other unsaved changes would be lost.
    if (dirty && rows.some((r) => r.key !== row.key && JSON.stringify(r) !== JSON.stringify(ready!.saved.find((s) => s.key === r.key)))) return toast(t('Enregistrez d’abord vos changements'))
    if (row.lead_count > 0 && !moveTo) {
      const first = targetsFor(row)[0]
      return setRemoving({ row, moveTo: first?.key ?? '' })
    }
    setBusy(true)
    try {
      const res = await api.deleteLeadStage(companyUuid(company)!, row.key, moveTo)
      applySaved(res.stages)
      setRemoving(null)
      logChange(me, 'parametres', 'A supprimé l’étape de lead « {name} »', { name: row.label })
      toast(res.moved_leads ? t('Étape supprimée · {n} leads déplacés', { n: res.moved_leads }) : t('Étape supprimée'))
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
    <Card title={t('Étapes de lead')} icon={Funnel} pad={false}>
      <div className="px-5 pt-3 flex flex-wrap items-start gap-3">
        <p className="text-xs text-ink-mute flex-1 min-w-[14rem]">
          {t('Nom, couleur et ordre des étapes de la compagnie (colonnes du tableau des leads). Les étapes du système ne se suppriment pas; celles marquées d’un cadenas suivent les soumissions du lead.')}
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
            {rows.map((r, i) => {
              const followsQuote = !!r.key && QUOTE_STAGE_KEYS.includes(r.key)
              return (
                <li key={idOf(r)} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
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
                    <ColorWheel value={r.color} onChange={(color) => patch(i, { color })} label={t('Couleur de « {name} »', { name: r.label })} />
                  ) : (
                    <span className="w-5 h-5 rounded-full shrink-0" style={{ background: r.color }} aria-hidden />
                  )}
                  <input
                    className="form-input h-8 flex-1 min-w-[8rem]"
                    // A built-in name not renamed follows the UI language (kept French on the server).
                    value={builtInFr(r) ? t(r.label) : r.label}
                    maxLength={60}
                    disabled={!isAdmin}
                    onChange={(e) => patch(i, { label: builtInFr(r) !== undefined && e.target.value === t(builtInFr(r)!) ? builtInFr(r)! : e.target.value })}
                    aria-label={t('Nom affiché')}
                  />
                  <Badge color={r.color} dot className="hidden sm:inline-flex">
                    {(builtInFr(r) ? t(r.label) : r.label).trim() || '—'}
                  </Badge>
                  <span className="text-2xs text-ink-mute tnum w-16 text-right shrink-0">{r.key ? t('{n} leads', { n: r.lead_count }) : t('Nouvelle')}</span>
                  {r.is_system ? (
                    <span className="p-1.5 text-ink-faint" title={followsQuote ? t('Suit les soumissions du lead (ne se choisit pas à la main)') : t('Étape du système')}>
                      <Lock className={cn('w-3.5 h-3.5', followsQuote && 'text-ink-mute')} />
                    </span>
                  ) : isAdmin ? (
                    <button className="p-1.5 rounded-md hover:bg-tone-critical-soft hover:text-tone-critical-ink" aria-label={t('Supprimer')} disabled={busy} onClick={() => void remove(r)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="w-7" />
                  )}
                </li>
              )
            })}
          </ul>
          {isAdmin ? (
            <>
              <form
                className="flex gap-2 p-3 border-t border-hairline bg-sand/40"
                onSubmit={(e) => {
                  e.preventDefault()
                  add()
                }}
              >
                <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder={t('Nouvelle étape…')} className="form-input" aria-label={t('Nouvelle étape')} />
                <button className="btn btn-md btn-secondary" disabled={!draft.trim()}>
                  <Plus className="w-4 h-4" />
                  {t('Ajouter')}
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
            <p className="px-5 py-3 border-t border-hairline text-xs text-ink-mute">{t('Seul un administrateur de la compagnie peut modifier les étapes.')}</p>
          )}
        </>
      )}
      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? t('Supprimer l’étape « {name} »?', { name: removing.row.label }) : ''}
        footer={
          <>
            <button className="btn btn-sm btn-ghost" onClick={() => setRemoving(null)}>
              {t('Annuler')}
            </button>
            <button className="btn btn-sm bg-tone-critical text-white hover:opacity-90" disabled={!removing?.moveTo || busy} onClick={() => removing && void remove(removing.row, removing.moveTo)}>
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              {t('Supprimer')}
            </button>
          </>
        }
      >
        {removing && (
          <div className="space-y-3">
            <p className="text-sm text-ink-secondary">{t('{n} leads sont à cette étape. Choisissez où les déplacer avant de la supprimer.', { n: removing.row.lead_count })}</p>
            <Dropdown className="form-input" value={removing.moveTo} onChange={(e) => setRemoving({ ...removing, moveTo: e.target.value })} aria-label={t('Déplacer les leads vers')}>
              {targetsFor(removing.row).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </Dropdown>
          </div>
        )}
      </Modal>
    </Card>
  )
}
