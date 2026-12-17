/**
 * Signature Gouttières with the server: « Quantités » is the quote's cost lines (the same lines as Coûtants, which feed
 * the « Bon de quantités » and the costs). The rep types over a quantity: PATCH /quotes/:id/cost-lines/:lineId.
 *
 * Next to each line, the quantity computed from the gutter form (Obligations) when it differs; « Appliquer le
 * formulaire » sets those lines (or adds them from the catalogue). Computed items with no catalogue match are listed
 * so the rep can add the right item by hand.
 */
import { useMemo, useState } from 'react'
import { ClipboardList, Trash2, Wand2 } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { toNum } from '../../../api/mappers'
import type { ApiQuote, CatalogueCostItem, GutterObligations, RoofType } from '../../../api/types'
import { BuilderSection } from '../../../components/quote-shared'
import { NumberInput } from '../../../components/number-input'
import { t } from '../../../i18n'
import { toast } from '../../../lib/toast'
import { cn, money, num } from '../../../lib/utils'
import { WorkOrder } from '../GutterSections'
import { gutterKind, gutterLines } from '../../../data/quote-builder'
import type { Builder } from '../useQuoteBuilder'
import { parseQty, type ApiQuoteState } from './useApiQuote'

type S = ApiQuoteState & { quote: ApiQuote }
const ROOF_FR: Record<RoofType, string> = { shingles: 'Bardeaux', metal: 'Tôle', membrane: 'Membrane' }

/** Lower case, no accents, « 3 × 4 » = « 3x4 », words without their plural s. */
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d)\s*[x×]\s*(\d)/g, '$1x$2')
    .replace(/"/g, ' po')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w))
    .join(' ')

/** Computed items whose catalogue name differs by more than spelling (Signature Gouttières' catalogue). */
const ALIASES: Record<string, string[]> = {
  'E.G.E — Enlever gouttières existantes': ['E.G.E Enlever gouttières existante'],
  'Gouttières 5 po (pi lin.)': ['Gouttières 5"'],
  'Modèle Distinction 6 po avec crochet': ['Modèles Distinction 6 po avec Crochet'],
  'Coudes A75 / B75': ['Coude A75'],
  'T-Rex XL M-5800': ['T-REX 5800'],
}

function matchItem(name: string, items: CatalogueCostItem[]): CatalogueCostItem | undefined {
  const wanted = [name, ...(ALIASES[name] ?? [])].map(norm)
  return items.find((i) => wanted.includes(norm(i.name)))
}

export function ApiQuantitesSection({ s, b }: { s: S; b: Builder }) {
  const { quote, catalogue, costView, run, readOnly } = s
  const [orderOpen, setOrderOpen] = useState(false)
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({})
  const lines = quote.cost_lines
  const items = useMemo(() => (catalogue?.cost_general_categories ?? []).flatMap((g) => g.categories.flatMap((c) => c.items.filter((i) => i.is_active))), [catalogue])

  // The form's quantities, by catalogue item (two computed rows on one item add up). Only the saved form counts: the
  // protection plan is a priced add-on of the quote, not a cost line, and this device's draft choices are left out.
  const computed = useMemo(() => gutterLines(b.gutter, { kind: gutterKind(quote.work_type?.name ?? '') }), [b.gutter, quote.work_type?.name])
  const fromForm = useMemo(() => {
    const byItem = new Map<string, { item: CatalogueCostItem; qty: number }>()
    const missing: { item: string; qty: number; unit: string }[] = []
    for (const l of computed) {
      const item = matchItem(l.item, items)
      if (!item) missing.push({ item: l.item, qty: l.qty, unit: l.unit })
      else byItem.set(item.id, { item, qty: (byItem.get(item.id)?.qty ?? 0) + l.qty })
    }
    return { byItem, missing }
  }, [computed, items])
  const formQty = (costItemId: string | null) => (costItemId ? fromForm.byItem.get(costItemId)?.qty : undefined)
  // Lines to set or add so the quote matches the form.
  const toApply = [...fromForm.byItem.values()]
    .map(({ item, qty }) => ({ item, qty, line: lines.find((l) => l.cost_item_id === item.id) }))
    .filter((x) => !x.line || toNum(x.line.quantity) !== x.qty)

  // « Travaux » on the work order: only what the quote on the server says (no defaults from this device).
  const o = (quote.work_type?.obligation_form === 'gutter' ? quote.obligations : null) as GutterObligations | null
  const work = (() => {
    if (!o) return []
    const out: string[] = []
    const model = [o.gutter_size_in ? t('Gouttières {size} po', { size: o.gutter_size_in }) : '', o.material ? t(o.material === 'steel' ? 'Acier' : 'Aluminium') : ''].filter(Boolean).join(' · ')
    if (model) out.push(model)
    const colour = o.gutter_color?.trim()
    const down = o.downspout_color?.trim()
    if (colour || down) out.push(down && down !== colour ? t('Gouttières : {g} · Descentes : {d}', { g: colour || '—', d: down }) : t('Couleur : {c}', { c: colour ?? '' }))
    const site = [o.storeys ? `${t('Étages')} : ${o.storeys}` : '', o.ladders ? `${t('Échelles')} : ${o.ladders}` : '', o.roof_type ? `${t('Toit')} : ${t(ROOF_FR[o.roof_type])}` : '', o.roof_pitch ? `${t('Pente du toit')} : ${o.roof_pitch}` : ''].filter(Boolean).join(' · ')
    if (site) out.push(site)
    if (o.remove_existing) out.push(t('Enlever et disposer (E.G.E)'))
    for (const a of quote.addons.filter((x) => x.option_group && x.is_included)) out.push(t('Protection : {tier}', { tier: a.description }))
    return out
  })()

  const saveQty = (lineId: string, current: string) => {
    const draft = qtyDraft[lineId]
    setQtyDraft((d) => {
      const n = { ...d }
      delete n[lineId]
      return n
    })
    if (draft === undefined) return
    const parsed = parseQty(draft)
    if (parsed === undefined || parsed === null) return toast(t('Quantité invalide (ex. 12,5).'))
    if (Number(parsed) === Number(current)) return
    void run(() => api.editCostLine(quote.id, lineId, parsed))
  }

  const applyForm = () =>
    run(async () => {
      let q = quote
      for (const x of toApply) {
        const qty = String(Math.round(x.qty * 100) / 100)
        q = x.line ? await api.editCostLine(quote.id, x.line.id, qty) : await api.addCostLine(quote.id, { cost_item_id: x.item.id, quantity: qty })
      }
      return q
    }, t('Quantités du formulaire appliquées'))

  return (
    <BuilderSection
      id="quantites"
      title={t('Quantités')}
      actions={
        <>
          {toApply.length > 0 && !readOnly && (
            <button className="btn btn-sm btn-ghost" disabled={s.pending > 0} onClick={() => void applyForm()}>
              <Wand2 className="w-4 h-4" />
              {t('Appliquer le formulaire ({n})', { n: toApply.length })}
            </button>
          )}
          <button className="btn btn-sm btn-secondary" onClick={() => setOrderOpen(true)}>
            <ClipboardList className="w-4 h-4" />
            {t('Bon de travail')}
          </button>
        </>
      }
    >
      {lines.length === 0 ? (
        <p className="text-sm text-ink-mute">
          {fromForm.byItem.size ? t('Aucune ligne encore : « Appliquer le formulaire » ajoute les quantités calculées.') : t('Entrez les longueurs dans les mesures : les quantités se calculent seules.')}
        </p>
      ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full min-w-[440px] text-sm">
            <thead>
              <tr className="border-b border-hairline">
                <th className="th pl-0">{t('Item')}</th>
                <th className="th text-right">{t('Qté')}</th>
                {costView && <th className="th text-right">{t('Coûtant')}</th>}
                {costView && <th className="th text-right pr-0">{t('Total coûtant')}</th>}
                <th className="th w-8 pr-0" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {lines.map((l) => {
                const form = formQty(l.cost_item_id)
                const differs = form !== undefined && form !== toNum(l.quantity)
                return (
                  <tr key={l.id} className={cn(differs && 'bg-tone-warn-soft/40')}>
                    <td className="py-1.5 pr-2 text-ink-secondary">
                      {l.description} <span className="text-2xs text-ink-faint">· {l.category_label}</span>
                      {differs && <span className="block text-2xs text-tone-warn-ink">{t('Formulaire : {n} {unit}', { n: num(form), unit: l.unit ?? '' })}</span>}
                    </td>
                    <td className="py-1.5 text-right">
                      <span className="inline-flex items-center gap-1.5">
                        <NumberInput
                          inputMode="decimal"
                          disabled={readOnly}
                          value={qtyDraft[l.id] ?? String(toNum(l.quantity))}
                          onChange={(e) => setQtyDraft((d) => ({ ...d, [l.id]: e.target.value }))}
                          onBlur={() => saveQty(l.id, l.quantity)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                          className={cn('w-20 h-8 px-2 rounded-md border text-right tnum text-sm focus:outline-none focus:border-primary', differs ? 'border-tone-warn' : 'border-hairline-input')}
                          aria-label={t('Quantité {item}', { item: l.description })}
                        />
                        <span className="text-2xs text-ink-mute w-10 text-left">{l.unit ?? ''}</span>
                      </span>
                    </td>
                    {costView && <td className="py-1.5 text-right tnum text-ink-mute">{l.unit_cost == null ? '—' : money(toNum(l.unit_cost))}</td>}
                    {costView && <td className="py-1.5 text-right tnum font-semibold">{l.unit_cost == null ? '—' : money(toNum(l.quantity) * toNum(l.unit_cost), false)}</td>}
                    <td className="py-1.5 pl-1 text-right">
                      <button
                        onClick={() => void run(() => api.removeCostLine(quote.id, l.id))}
                        disabled={readOnly || s.pending > 0}
                        className="p-1.5 rounded-md text-ink-faint hover:text-tone-critical-ink hover:bg-tone-critical-soft disabled:opacity-30"
                        aria-label={t('Retirer {item}', { item: l.description })}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {toApply.some((x) => !x.line) && (
        <p className="text-xs text-ink-mute mt-3">
          {t('Selon le formulaire, à ajouter : {list}', { list: toApply.filter((x) => !x.line).map((x) => `${x.item.name} (${num(x.qty)} ${x.item.unit ?? ''})`.trim()).join(' · ') })}
        </p>
      )}
      {fromForm.missing.length > 0 && (
        <p className="text-xs text-ink-mute mt-2">
          {t('Calculés mais absents du catalogue (ajoutez-les dans Coûtants au besoin) : {list}', { list: fromForm.missing.map((m) => `${t(m.item)} (${num(m.qty)} ${t(m.unit)})`).join(' · ') })}
        </p>
      )}
      <p className="text-xs text-ink-mute mt-3">{t('Ce sont les lignes de la soumission (Coûtants) : elles alimentent le bon de quantités et les coûts. Le bon de travail les reprend, sans prix.')}</p>
      <WorkOrder
        b={b}
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        note={quote.work_order_note ?? ''}
        materials={lines.map((l) => ({ item: l.description, qty: toNum(l.quantity), unit: l.unit ?? '' }))}
        work={work}
      />
    </BuilderSection>
  )
}
