/** Paramètres → Statuts: two tabs, lead stages and quote statuses (name, colour), follow-up switch, order, refusal reasons. */
import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, CircleSlash, Funnel, ListOrdered, Lock, Plus, Trash2 } from 'lucide-react'
import { Badge, Card, Empty, Tabs } from '../../../components/ui'
import { ColorWheel } from '../../../components/ColorWheel'
import { confirmAction } from '../../../components/states'
import { useAuth } from '../../../auth/AuthContext'
import { API_MODE } from '../../../api/config'
import { REFUSAL_CHOICES } from '../../../api/mappers'
import { QUOTES, STATUS_TONE } from '../../../data/mock'
import { REFUSAL_REASONS, STATUS_DEFS, addRefusalReason, removeRefusalReason, saveStatuses, type StatusDef } from '../../../data/settings'
import { LEAD_STAGE_KEYS, STATUS_STYLES, TONE_HEX, saveStatusStyles, type StatusStyle, type StyleKind } from '../../../data/status-style'
import { useStore } from '../../../data/store'
import { toast } from '../../../lib/toast'
import { cn } from '../../../lib/utils'
import { t } from '../../../i18n'
import { logChange } from './data'
import { Toggle } from './shared'
import { ApiLeadStagesCard } from './ApiLeadStagesCard'
import { ApiQuoteStatusesCard } from './ApiQuoteStatusesCard'

/** One editable row: `name` is the fixed key, `label` / `color` what is shown. */
type Row = StatusDef & { label: string; color: string }

const defaultHex = (kind: StyleKind, name: string, tone: StatusDef['tone']) =>
  TONE_HEX[(kind === 'quote' ? STATUS_TONE[name] : undefined) ?? tone]

function quoteRows(): Row[] {
  return STATUS_DEFS.map((s) => {
    const st = STATUS_STYLES.quote[s.name]
    return { ...s, label: st?.label ?? t(s.name), color: st?.color ?? defaultHex('quote', s.name, s.tone) }
  })
}
function leadRows(): Row[] {
  return LEAD_STAGE_KEYS.map(({ key, tone }) => {
    const st = STATUS_STYLES.lead[key]
    return { name: key, tone, stopsFollowUps: false, system: true, label: st?.label ?? t(key), color: st?.color ?? TONE_HEX[tone] }
  })
}
/** Only what differs from the built-in name and colour is saved. */
function stylesOf(kind: StyleKind, rows: Row[]) {
  const map: Record<string, StatusStyle> = {}
  for (const r of rows) {
    const st: StatusStyle = {}
    if (r.label.trim() && r.label.trim() !== t(r.name)) st.label = r.label.trim()
    if (r.color.toLowerCase() !== defaultHex(kind, r.name, r.tone)) st.color = r.color.toLowerCase()
    if (st.label || st.color) map[r.name] = st
  }
  return map
}

export function StatusesTab() {
  useStore()
  const me = useAuth().user?.name ?? '—'
  // Lead stages and quote statuses each on their own tab (the refusal reasons go with the quotes).
  const [tab, setTab] = useState<'leads' | 'quotes'>('leads')
  return (
    <div className="space-y-4">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'leads', label: t('Étapes des leads') },
          { value: 'quotes', label: t('Statuts des soumissions') },
        ]}
      />
      {tab === 'leads' ? (
        <div className="min-w-0">{API_MODE ? <ApiLeadStagesCard me={me} /> : <LeadStagesCard me={me} />}</div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
          <div className="min-w-0">{API_MODE ? <ApiQuoteStatusesCard me={me} /> : <QuoteStatusesCard me={me} />}</div>
          {API_MODE ? <ApiRefusalReasonsCard /> : <RefusalReasonsCard me={me} />}
        </div>
      )}
    </div>
  )
}

/** Name field, colour wheel and preview, shared by both lists. */
function NameAndColor({ row, onChange }: { row: Row; onChange: (p: Partial<Row>) => void }) {
  return (
    <>
      <ColorWheel value={row.color} onChange={(color) => onChange({ color })} label={t('Couleur de « {name} »', { name: row.label || t(row.name) })} />
      <input className="form-input h-8 flex-1 min-w-[8rem]" value={row.label} onChange={(e) => onChange({ label: e.target.value })} placeholder={t(row.name)} aria-label={t('Nom affiché')} />
      <Badge color={row.color} dot className="hidden sm:inline-flex">
        {row.label.trim() || t(row.name)}
      </Badge>
    </>
  )
}

function SaveBar({ dirty, onReset, onSave }: { dirty: boolean; onReset: () => void; onSave: () => void }) {
  return (
    <div className="flex justify-end gap-2 p-3 border-t border-hairline">
      <button className="btn btn-sm btn-ghost" disabled={!dirty} onClick={onReset}>
        {t('Annuler')}
      </button>
      <button className="btn btn-sm btn-primary" disabled={!dirty} onClick={onSave}>
        <Check className="w-4 h-4" />
        {t('Enregistrer')}
      </button>
    </div>
  )
}

function QuoteStatusesCard({ me }: { me: string }) {
  const { can } = useAuth()
  const [list, setList] = useState(quoteRows)
  const [draft, setDraft] = useState('')
  const dirty = JSON.stringify(list) !== JSON.stringify(quoteRows())

  const patch = (i: number, p: Partial<Row>) => setList((l) => l.map((s, k) => (k === i ? { ...s, ...p } : s)))
  const move = (i: number, dir: number) =>
    setList((l) => {
      const j = i + dir
      if (j < 0 || j >= l.length) return l
      const next = [...l]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  const add = () => {
    const name = draft.trim()
    if (!name) return
    if (list.some((s) => s.name.toLowerCase() === name.toLowerCase() || s.label.toLowerCase() === name.toLowerCase())) return toast(t('Ce statut existe déjà'))
    setList((l) => [...l, { name, label: name, tone: 'neutral', color: TONE_HEX.neutral, stopsFollowUps: false, system: false }])
    setDraft('')
  }
  const remove = async (i: number) => {
    const s = list[i]
    const n = QUOTES.filter((q) => q.status === s.name).length
    if (n > 0) return toast(t('{n} soumissions ont ce statut : changez-les avant de le supprimer', { n }))
    if (!(await confirmAction({ title: t('Supprimer le statut « {name} »?', { name: s.label }), confirmLabel: t('Supprimer'), danger: true }))) return
    setList((l) => l.filter((_, k) => k !== i))
  }
  const save = () => {
    const names = list.map((s) => (s.label.trim() || t(s.name)).toLowerCase())
    if (new Set(names).size !== names.length) return toast(t('Deux statuts portent le même nom'))
    saveStatuses(list.map(({ label: _l, color: _c, ...s }) => s))
    saveStatusStyles('quote', stylesOf('quote', list))
    setList(quoteRows())
    logChange(me, 'parametres', 'A modifié les statuts de soumission', {})
    toast(t('Statuts enregistrés'))
  }

  return (
    <Card title={t('Statuts de soumission')} icon={ListOrdered} pad={false}>
      <p className="px-5 pt-3 text-xs text-ink-mute">
        {API_MODE
          ? t('Changez le nom affiché et la couleur de chaque statut. La liste des statuts est fixée par le système.')
          : t("L'ordre est celui du pipeline et des filtres. Les statuts du système peuvent être renommés mais pas supprimés.")}
      </p>
      <ul className="divide-y divide-hairline mt-2">
        {list.map((s, i) => (
          <li key={s.name} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <span className="flex flex-col">
              <button aria-label={t('Monter')} onClick={() => move(i, -1)} disabled={i === 0} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button aria-label={t('Descendre')} onClick={() => move(i, 1)} disabled={i === list.length - 1} className="p-0.5 rounded hover:bg-stone disabled:opacity-30">
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </span>
            <NameAndColor row={s} onChange={(p) => patch(i, p)} />
            <label className="flex items-center gap-2 text-xs text-ink-mute ml-auto" title={t('Arrête les relances automatiques')}>
              <span className="hidden md:inline">{t('Arrête les relances')}</span>
              <Toggle on={s.stopsFollowUps} onChange={(v) => patch(i, { stopsFollowUps: v })} label={t('Arrête les relances automatiques')} />
            </label>
            {s.system ? (
              <span className="p-1.5 text-ink-faint" title={t('Statut du système')}>
                <Lock className="w-3.5 h-3.5" />
              </span>
            ) : can('delete') ? (
              <button className="p-1.5 rounded-md hover:bg-tone-critical-soft hover:text-tone-critical-ink" aria-label={t('Supprimer')} onClick={() => remove(i)}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {/* The backend has a fixed set of statuses: new ones only in demo mode. */}
      {!API_MODE && (
        <form
          className="flex gap-2 p-3 border-t border-hairline bg-sand/40"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('Nouveau statut personnalisé…')} className="form-input" aria-label={t('Nouveau statut')} />
          <button className="btn btn-md btn-secondary" disabled={!draft.trim()}>
            <Plus className="w-4 h-4" />
            {t('Ajouter')}
          </button>
        </form>
      )}
      <SaveBar dirty={dirty} onReset={() => setList(quoteRows())} onSave={save} />
    </Card>
  )
}

function LeadStagesCard({ me }: { me: string }) {
  const [list, setList] = useState(leadRows)
  const dirty = JSON.stringify(list) !== JSON.stringify(leadRows())
  const patch = (i: number, p: Partial<Row>) => setList((l) => l.map((s, k) => (k === i ? { ...s, ...p } : s)))
  const save = () => {
    const names = list.map((s) => (s.label.trim() || t(s.name)).toLowerCase())
    if (new Set(names).size !== names.length) return toast(t('Deux étapes portent le même nom'))
    saveStatusStyles('lead', stylesOf('lead', list))
    setList(leadRows())
    logChange(me, 'parametres', 'A modifié les étapes de lead', {})
    toast(t('Étapes enregistrées'))
  }
  return (
    <Card title={t('Étapes de lead')} icon={Funnel} pad={false}>
      <p className="px-5 pt-3 text-xs text-ink-mute">{t("Changez le nom affiché et la couleur de chaque étape. Les étapes suivent l'ordre du parcours d'un lead.")}</p>
      <ul className="divide-y divide-hairline mt-2">
        {list.map((s, i) => (
          <li key={s.name} className={cn('flex flex-wrap items-center gap-2 px-4 py-2.5', i === list.length - 1 && 'bg-sand/30')}>
            <span className="w-5 text-center text-xs font-semibold text-ink-faint tnum">{i < list.length - 1 ? i + 1 : '—'}</span>
            <NameAndColor row={s} onChange={(p) => patch(i, p)} />
          </li>
        ))}
      </ul>
      <SaveBar dirty={dirty} onReset={() => setList(leadRows())} onSave={save} />
    </Card>
  )
}

function RefusalReasonsCard({ me }: { me: string }) {
  useStore()
  const canDelete = useAuth().can('delete')
  const [draft, setDraft] = useState('')
  const add = () => {
    const r = draft.trim()
    if (!r) return
    if (!addRefusalReason(r)) return toast(t('Cette raison existe déjà'))
    logChange(me, 'parametres', 'A ajouté la raison de refus « {r} »', { r })
    setDraft('')
  }
  const remove = async (r: string) => {
    if (!(await confirmAction({ title: t('Supprimer la raison « {r} »?', { r: t(r) }), body: t('Les soumissions déjà refusées gardent leur raison.'), confirmLabel: t('Supprimer'), danger: true }))) return
    removeRefusalReason(r)
    logChange(me, 'parametres', 'A supprimé la raison de refus « {r} »', { r })
  }
  return (
    <Card title={t('Raisons de refus')} icon={CircleSlash} pad={false}>
      <p className="px-5 pt-3 text-xs text-ink-mute">{t('Demandées quand une soumission passe à « Refusé ». Elles alimentent les rapports.')}</p>
      {REFUSAL_REASONS.length === 0 ? (
        <Empty icon={CircleSlash} title={t('Aucune raison')} />
      ) : (
        <ul className="divide-y divide-hairline mt-2">
          {REFUSAL_REASONS.map((r) => (
            <li key={r} className="flex items-center gap-2 px-4 py-2 text-sm text-ink-secondary">
              <span className="flex-1">{t(r)}</span>
              <button className={cn('p-1.5 rounded-md hover:bg-tone-critical-soft hover:text-tone-critical-ink', (r === 'Autre' || !canDelete) && 'invisible')} aria-label={t('Supprimer')} onClick={() => remove(r)}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2 p-3 border-t border-hairline bg-sand/40"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('Nouvelle raison…')} className="form-input" aria-label={t('Nouvelle raison de refus')} />
        <button className="btn btn-md btn-secondary" disabled={!draft.trim()} aria-label={t('Ajouter')}>
          <Plus className="w-4 h-4" />
        </button>
      </form>
    </Card>
  )
}

/** With the server, the refusal reasons are a fixed list (the refusal_reason enum): shown, not editable. */
function ApiRefusalReasonsCard() {
  return (
    <Card title={t('Raisons de refus')} icon={CircleSlash} pad={false}>
      <p className="px-5 pt-3 text-xs text-ink-mute">{t('Demandées quand une soumission passe à « Refusé ». Elles alimentent les rapports. La liste est fixée par le système.')}</p>
      <ul className="divide-y divide-hairline mt-2">
        {REFUSAL_CHOICES.map((r) => (
          <li key={r} className="flex items-center gap-2 px-4 py-2 text-sm text-ink-secondary">
            <span className="flex-1">{t(r)}</span>
            <Lock className="w-3.5 h-3.5 text-ink-faint" aria-label={t('Raison du système')} />
          </li>
        ))}
      </ul>
    </Card>
  )
}
