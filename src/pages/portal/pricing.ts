/**
 * Client-portal helpers. Pricing, tiers, CAA and scope all come from the quote builder
 * (`quotePricing`, `setGutterChoice`, `quoteScope` in data/quote-builder.ts) so the portal can never
 * disagree with the builder (PDF 3.2). Only the drawn signature image is kept here, for the session.
 */
import { CAA_RATE, chosenOptions, depositStep, fillClause, getDraft, quotePricing, quoteSchedule, quoteScope, setAddonChoice, setGutterChoice, type PriceLine, type QuotePricing, type TierId } from '../../data/quote-builder'
import type { QuoteRecord } from '../../data/store'
import type { ApiQuote } from '../../api/types'
import { toNum } from '../../api/mappers'
import { t } from '../../i18n'

export { CAA_RATE, chosenOptions, depositStep, setAddonChoice, type PriceLine, type TierId }
export type Pricing = Pick<QuotePricing, 'lines' | 'tiers' | 'tier' | 'caaDiscount' | 'before' | 'subtotal' | 'gst' | 'qst' | 'total'>

/** Days the consumer has to cancel after signing (art. 58 LPC). */
export const CANCELLATION_DAYS = 10

/** Label of a priced line in the current language. */
export const lineLabel = (l: PriceLine) => t(l.label, { item: l.item ? t(l.item) : '' })

/** Same breakdown as the builder (header, Prix, PDF). */
export const portalPricing = (q: QuoteRecord): Pricing => quotePricing(q)

/**
 * API mode (client link and staff preview, every company): the breakdown from the quote as the server returns it.
 * The amounts are the server's own (subtotal, taxes, total): nothing is computed here. The lines show the base price,
 * the add-ons included in the price (the chosen protection plans among them) and the discount; when those lines do not
 * add up to the server's subtotal (a price built from cost lines, which the client page does not receive), one line
 * with the subtotal is shown instead. The CAA-Québec discount (member number on the quote) is its own line.
 */
export function apiPortalPricing(detail: ApiQuote, workType: string): Pricing {
  const subtotal = toNum(detail.totals.subtotal)
  const lines: PriceLine[] = []
  if (detail.base_price != null) lines.push({ label: '{item}', item: workType, amount: toNum(detail.base_price) })
  for (const a of detail.addons.filter((x) => x.is_included)) lines.push({ label: a.option_group ? 'Protection · {item}' : 'Ajout · {item}', item: a.description, amount: toNum(a.amount) })
  const discount = toNum(detail.discount_amount)
  if (discount) lines.push({ label: 'Escompte', amount: -discount })
  const caa = toNum(detail.caa_discount_amount ?? 0)
  if (caa) lines.push({ label: 'Rabais CAA-Québec', amount: -caa })
  const sum = lines.reduce((n, l) => n + l.amount, 0)
  const shown = lines.length && Math.abs(sum - subtotal) < 0.01 ? lines : [{ label: '{item}', item: workType, amount: subtotal }]
  return { lines: shown, tiers: undefined, tier: undefined, caaDiscount: caa, before: subtotal + caa, subtotal, gst: toNum(detail.totals.gst), qst: toNum(detail.totals.qst), total: toNum(detail.totals.total) }
}

/**
 * API mode: what the client sees as the work, from the quote on the server. Scope items by section; expertise items
 * marked « inclus » (or « à vérifier », flagged) go under their section too, those « non inclus » become exclusions,
 * as does any scope section named « Exclusions ».
 */
export function apiPortalScope(detail: ApiQuote): { included: { name: string; lines: string[] }[]; exclusions: string[]; toVerify: string[] } {
  const sections = new Map<string, string[]>()
  const exclusions: string[] = []
  // QA #67: « à vérifier » items get their own list, never under « Ce qui est inclus » with a green check.
  const toVerify: string[] = []
  const add = (name: string, line: string) => {
    const key = name.trim() || t('Travaux')
    sections.set(key, [...(sections.get(key) ?? []), line])
  }
  for (const s of [...detail.scope_items].sort((a, b) => a.sort_order - b.sort_order)) {
    if (/^exclusion/i.test(s.section_title.trim())) exclusions.push(s.text)
    else add(s.section_title, s.text)
  }
  for (const e of [...detail.expertise_items].sort((a, b) => a.sort_order - b.sort_order)) {
    if (e.status === 'not_included') exclusions.push(e.text)
    else if (e.status === 'to_verify') toVerify.push(e.text)
    else add(e.section_name, e.text)
  }
  return { included: [...sections].map(([name, lines]) => ({ name, lines })), exclusions, toVerify }
}

/** The client's protection tier / CAA choice: saved on the quote's draft and its amount. */
export const choicesOf = (q: QuoteRecord) => {
  const d = getDraft(q)
  return { tier: d.tier, caa: d.caa, caaNo: d.caaNo, options: d.addons.filter((a) => a.optional && a.price > 0) }
}
export const setChoice = (q: QuoteRecord, patch: { tier?: TierId; caa?: boolean; caaNo?: string }) => setGutterChoice(q.id, patch)

// ── Drawn signature (this page's drawing, or the one saved on the server) ─────
export { signatureImage, saveSignatureImage } from '../../data/signature-images'

/**
 * Scope shown to the client: the clauses the rep ticked in the builder (tokens filled in, translated),
 * grouped by section without exclusions, and the ticked exclusions.
 */
export function portalScope(q: QuoteRecord): { included: { name: string; lines: string[] }[]; exclusions: string[] } {
  const { sections, checked, values } = quoteScope(q)
  const show = (l: string) => fillClause(t(l), values)
  const included = sections
    .filter((s) => s.name !== 'Exclusions')
    .map((s) => ({ name: s.name, lines: s.lines.filter((l) => checked.has(l)).map(show) }))
    .filter((s) => s.lines.length)
  const exclusions = (sections.find((s) => s.name === 'Exclusions')?.lines ?? []).filter((l) => checked.has(l)).map(show)
  return { included, exclusions }
}

const round5 = (n: number) => Math.round(n / 5) * 5

/** Rénovations: the price split by budget category, in proportion to the builder's selling prices. */
export function renoBudget(q: QuoteRecord, subtotal: number): { cat: string; amount: number }[] {
  const byCat = new Map<string, number>()
  for (const l of getDraft(q).costs) byCat.set(l.cat, (byCat.get(l.cat) ?? 0) + l.qty * l.sell)
  const sum = [...byCat.values()].reduce((n, v) => n + v, 0) || 1
  const rows = [...byCat.entries()].filter(([, v]) => v > 0).map(([cat, v]) => ({ cat, amount: round5((v / sum) * subtotal) }))
  if (rows.length) rows[rows.length - 1].amount += subtotal - rows.reduce((n, r) => n + r.amount, 0)
  return rows
}

/** Rénovations: the project description written by the rep in the builder, if any. */
export const renoDescription = (q: QuoteRecord) => getDraft(q).description.trim()

/** Payment schedule picked on the quote (or the company default), with amounts on the total. */
/**
 * The payment steps over the tax-included total. API mode: the schedule kept on the quote (none: no steps, the
 * quote's payment terms are shown instead); demo: this device's draft.
 */
export const paymentSchedule = (q: QuoteRecord, total: number, detail?: ApiQuote) =>
  detail
    ? (detail.payment_schedule?.steps ?? []).map((s) => ({ label: s.label, pct: Number(s.percent), amount: Math.round(total * Number(s.percent)) / 100 }))
    : quoteSchedule(q, total)

/** Statuses meaning the quote is accepted (signed online or at the office). */
export const SIGNED_STATUSES = ['Signé', 'Payé', 'Terminé']

/** Signature record, with a fallback for quotes marked signed at the office. */
export function signatureOf(q: QuoteRecord, clientName: string) {
  return q.signature ?? { name: clientName, at: q.date + 'T12:00:00', ip: '', device: 'portal' as const }
}

/** Last moment the consumer can cancel (10 days after the signing day). */
export function cancellationDeadline(signedAt: string) {
  const d = new Date(signedAt)
  d.setDate(d.getDate() + CANCELLATION_DAYS)
  d.setHours(23, 59, 59, 999)
  return d
}

/** Whether the art. 58 cancellation is still open for this quote. */
export const canCancel = (q: QuoteRecord) => !!q.signature && q.status === 'Signé' && !q.cancellation && Date.now() <= cancellationDeadline(q.signature.at).getTime()

/** Offer validity: 30 days after the quote date. */
export function validUntil(q: QuoteRecord) {
  const d = new Date(q.date + 'T12:00')
  d.setDate(d.getDate() + 30)
  return d
}
