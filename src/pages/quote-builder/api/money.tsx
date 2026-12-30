/**
 * Quote parts saved on the server (frontend audit #14–#19): CAA-Québec member discount, payment schedule, real profit
 * (admin), work-order note, attached files and payments received.
 */
import { termsListStages } from './terms'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { BadgeCheck, ChevronDown, CircleDollarSign, ClipboardList, Download, FileText, LoaderCircle, Plus, Scale, Trash2, Upload, X } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import type { ApiActualProfit, ApiPaymentSchedule, ApiPaymentSummary, ApiQuote, ApiQuoteAttachment, CostEntryKind, PaymentMethod } from '../../../api/types'
import { BuilderSection, ToggleChip } from '../../../components/quote-shared'
import { confirmAction } from '../../../components/states'
import { Field } from '../../../components/ui'
import { Dropdown } from '../../../components/dropdown'
import { NumberInput } from '../../../components/number-input'
import { TODAY } from '../../../data/mock'
import { locale, t } from '../../../i18n'
import { toast } from '../../../lib/toast'
import { cn, money } from '../../../lib/utils'
import { parseMoney, type ApiQuoteState } from './useApiQuote'

type S = ApiQuoteState & { quote: ApiQuote }
const num = (d: string | number | null | undefined) => Number(d ?? 0) || 0
const pct = (d: string | number | null | undefined) => `${num(d).toLocaleString(locale(), { maximumFractionDigits: 2 })} %`
const shortDate = (iso: string) => new Date(iso.slice(0, 10) + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })

// ── #14 CAA-Québec ───────────────────────────────────────────────────────────
/** Member number on the quote: the server applies the company's rate (and cap) to the subtotal. */
export function ApiCaaOption({ s, always }: { s: S; always?: boolean }) {
  const { quote, run, readOnly } = s
  const saved = quote.caa_member_number ?? ''
  const [on, setOn] = useState(!!saved)
  const [no, setNo] = useState(saved)
  const [offered, setOffered] = useState<{ pct: string | null; max: string | null } | null>(null)
  useEffect(() => {
    setOn(!!saved)
    setNo(saved)
  }, [saved])
  useEffect(() => {
    let live = true
    api.getCompanySettings(quote.company_id).then(
      (c) => live && setOffered({ pct: c.caa_discount_pct ?? null, max: c.caa_discount_max ?? null }),
      () => live && setOffered({ pct: null, max: null }),
    )
    return () => {
      live = false
    }
  }, [quote.company_id])
  const save = (member: string | null) => run(() => api.updateQuote(quote.id, { caa_member_number: member }), member ? t('Rabais CAA appliqué') : t('Rabais CAA retiré'))
  const notOffered = offered && !offered.pct && !saved
  // Offered by the company (or already on the quote); Signature Gouttières always shows it.
  if (!always && (!offered || notOffered)) return null
  const rate = quote.caa_discount_pct ?? offered?.pct
  const cap = quote.caa_member_number ? quote.caa_discount_max : offered?.max
  return (
    <div className="rounded-lg border border-hairline p-3 space-y-2">
      <label className={cn('flex items-center gap-2 text-sm text-ink', notOffered && 'opacity-60')}>
        <input
          type="checkbox"
          checked={on}
          disabled={readOnly || !!notOffered || s.pending > 0}
          onChange={() => {
            if (on && saved) void save(null)
            setOn(!on)
            if (on) setNo('')
          }}
          className="w-4 h-4 accent-[var(--color-primary)]"
        />
        {t('Membre CAA-Québec')}
        {rate && <span className="text-xs text-ink-mute tnum">· {pct(rate)}{cap ? ` (${t('max {amount}', { amount: money(num(cap), false) })})` : ''}</span>}
      </label>
      {notOffered && <p className="text-2xs text-ink-mute">{t('Rabais CAA non configuré : Paramètres › Compagnie.')}</p>}
      {on && (
        <div className="flex gap-2">
          <input className="form-input h-8 text-sm flex-1 min-w-0" value={no} maxLength={30} disabled={readOnly} onChange={(e) => setNo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && no.trim() && no.trim() !== saved && !s.pending) void save(no.trim()) }} placeholder={t('No de membre CAA')} aria-label={t('No de membre CAA')} />
          {no.trim() !== saved && (
            <button type="button" className="btn btn-xs btn-primary h-8" disabled={!no.trim() || s.pending > 0} onClick={() => void save(no.trim())}>
              {t('Appliquer')}
            </button>
          )}
        </div>
      )}
      {saved && num(quote.caa_discount_amount) > 0 && (
        <p className="text-xs text-tone-good-ink tnum flex items-center gap-1">
          <BadgeCheck className="w-3.5 h-3.5" />
          {t('Rabais CAA : − {amount}', { amount: money(num(quote.caa_discount_amount)) })}
        </p>
      )}
    </div>
  )
}

// ── #15 Payment schedule ─────────────────────────────────────────────────────

/** The company's schedules as chips; the steps shown are the copy kept on the quote, split over the tax-included total. */
export function ApiPaymentSchedule({ s }: { s: S }) {
  const { quote, run, readOnly } = s
  const [list, setList] = useState<ApiPaymentSchedule[] | null>(null)
  useEffect(() => {
    let live = true
    api.listPaymentSchedules(quote.company_id).then(
      (l) => live && setList(l.filter((x) => x.is_active || x.id === quote.payment_schedule_id)),
      () => live && setList([]),
    )
    return () => {
      live = false
    }
  }, [quote.company_id, quote.payment_schedule_id])
  const total = num(quote.totals.total)
  const steps = quote.payment_schedule?.steps ?? []
  // QA #63: amounts to the cent, the last step taking the rounding so they add up to the total (as the client page).
  const amounts = (() => {
    const each = steps.map((x) => Math.round(total * num(x.percent)) / 100)
    if (each.length) each[each.length - 1] = Math.round((total - each.slice(0, -1).reduce((n, v) => n + v, 0)) * 100) / 100
    return each
  })()
  // QA #10: choosing a schedule also drops terms text that only lists payment stages (the schedule prints them).
  const pick = (id: string | null) =>
    run(() => api.updateQuote(quote.id, { payment_schedule_id: id, ...(id && termsListStages(quote.payment_terms) ? { payment_terms: null } : {}) }), t('Calendrier des paiements enregistré'))
  return (
    <>
      <p className="label-caps mt-6 mb-2">{t('Calendrier des paiements')}</p>
      {list === null ? (
        <p className="text-xs text-ink-mute">{t('Chargement…')}</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-ink-mute">{t('Aucun calendrier : un administrateur en crée dans Paramètres › Calendriers de paiement.')}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 mb-3" role="radiogroup" aria-label={t('Calendrier des paiements')}>
          {list.map((x) => (
            <ToggleChip key={x.id} active={quote.payment_schedule_id === x.id} onClick={() => !readOnly && s.pending === 0 && void pick(quote.payment_schedule_id === x.id ? null : x.id)}>
              {x.name}
              {x.is_default && <span className="text-2xs opacity-70"> · {t('par défaut')}</span>}
            </ToggleChip>
          ))}
        </div>
      )}
      {steps.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {steps.map((step, i) => (
            <div key={i} className="rounded-lg border border-hairline p-3">
              <p className="text-xs text-ink-mute">{step.label}</p>
              <p className="text-lg font-semibold tnum">{pct(step.percent)}</p>
              <p className="text-xs tnum text-ink-secondary">{money(amounts[i])}</p>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// ── #16 Real profit (admin) ──────────────────────────────────────────────────
const COST_KINDS: [CostEntryKind, string][] = [
  ['supplier_invoice', 'Facture fournisseur'],
  ['container', 'Conteneur'],
  ['wages', 'Salaires'],
  ['fixed_costs', 'Frais fixes'],
  ['other', 'Autre'],
]
const COST_LABEL = Object.fromEntries(COST_KINDS) as Record<CostEntryKind, string>

export function ApiActualProfit({ s }: { s: S }) {
  const { quote, readOnly } = s
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<ApiActualProfit | null>(null)
  const [busy, setBusy] = useState(false)
  const [final, setFinal] = useState('')
  const [entry, setEntry] = useState<{ kind: CostEntryKind; label: string; amount: string; date: string }>({ kind: 'supplier_invoice', label: '', amount: '', date: TODAY })
  const load = () =>
    api.getActualProfit(quote.id).then(
      (d) => {
        setData(d)
        setFinal(d.final_amount ?? '')
      },
      (e) => toast(errorMessage(e)),
    )
  useEffect(() => {
    if (open && !data) void load()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const call = async (fn: () => Promise<ApiActualProfit>, ok: string) => {
    setBusy(true)
    try {
      const d = await fn()
      setData(d)
      setFinal(d.final_amount ?? '')
      toast(ok)
      return true
    } catch (e) {
      toast(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const saveFinal = () => {
    const m = parseMoney(final)
    if (m === undefined) return toast(t('Montant invalide.'))
    void call(() => api.setFinalAmount(quote.id, m), t('Montant final enregistré'))
  }
  // QA #64: why a cost can't be added shows under the amount.
  const [amountErr, setAmountErr] = useState('')
  const addEntry = async (e: FormEvent) => {
    e.preventDefault()
    const m = parseMoney(entry.amount)
    const err = entry.amount.trim().startsWith('-') ? t('Le montant ne peut pas être négatif.') : entry.amount.trim() && m === undefined ? t('Montant invalide.') : ''
    setAmountErr(err)
    if (err) return
    if (!entry.label.trim() || !m) return toast(t('Entrez un libellé et un montant.'))
    if (await call(() => api.addCostEntry(quote.id, { kind: entry.kind, label: entry.label.trim(), amount: m, incurred_on: entry.date || null }), t('Coût ajouté')))
      setEntry({ ...entry, label: '', amount: '' })
  }
  const estimated = num(quote.costs?.margin_amount)
  const profit = num(data?.profit)
  return (
    <div className="mt-6 rounded-xl border border-hairline">
      <button onClick={() => setOpen((o) => !o)} className="w-full px-4 py-3 flex flex-wrap items-center gap-2 text-left" aria-expanded={open}>
        <Scale className="w-4 h-4 text-ink-mute" />
        <span className="text-sm font-semibold text-ink">{t('Profit réel')}</span>
        {data && <span className="text-xs text-ink-mute tnum">· {money(profit, false)}</span>}
        <ChevronDown className={cn('w-4 h-4 text-ink-mute ml-auto transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-4 pb-4 border-t border-hairline pt-4">
          {!data ? (
            <p className="text-xs text-ink-mute">{t('Chargement…')}</p>
          ) : (
            <div className="grid xl:grid-cols-[minmax(0,1fr)_260px] gap-5">
              <div className="space-y-4 min-w-0">
                <Field label={t('Montant final facturé (avant taxes)')}>
                  <div className="flex gap-2">
                    <NumberInput className="form-input tnum" wrapClassName="flex flex-1 min-w-0" inputMode="decimal" value={final} placeholder={String(num(data.subtotal_amount))} disabled={readOnly} onChange={(e) => setFinal(e.target.value)} suffix="$" />
                    {(final || '') !== (data.final_amount ?? '') && (
                      <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={saveFinal}>
                        {t('Enregistrer')}
                      </button>
                    )}
                  </div>
                  <span className="text-2xs text-ink-mute">{t('Vide : le sous-total signé compte.')}</span>
                </Field>
                <div>
                  <p className="label-caps mb-1.5">{t('Coûts réels')}</p>
                  {data.entries.length > 0 && (
                    <div className="rounded-lg border border-hairline divide-y divide-hairline mb-2">
                      {data.entries.map((x) => (
                        <div key={x.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                          <span className="text-2xs font-semibold text-ink-mute bg-sand rounded px-1.5 py-0.5 shrink-0">{t(COST_LABEL[x.kind])}</span>
                          <span className="flex-1 min-w-0 truncate text-ink-secondary">{x.label}</span>
                          {x.incurred_on && <span className="text-2xs text-ink-mute hidden sm:inline">{shortDate(x.incurred_on)}</span>}
                          <span className="tnum text-tone-critical-ink">− {money(num(x.amount), false)}</span>
                          {!readOnly && (
                            <button
                              type="button"
                              className="p-1.5 rounded-md text-ink-faint hover:text-tone-critical-ink hover:bg-tone-critical-soft"
                              aria-label={t('Retirer ce coût')}
                              disabled={busy}
                              onClick={async () => {
                                if (await confirmAction({ title: t('Retirer ce coût ?'), body: `${x.label} · ${money(num(x.amount), false)}`, confirmLabel: t('Retirer'), danger: true }))
                                  void call(() => api.removeCostEntry(quote.id, x.id), t('Coût retiré'))
                              }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {!readOnly && (
                    <form onSubmit={addEntry} className="grid grid-cols-2 gap-2 items-end">
                      <Field label={t('Type')}>
                        <Dropdown className="form-input" value={entry.kind} onChange={(e) => setEntry({ ...entry, kind: e.target.value as CostEntryKind })}>
                          {COST_KINDS.map(([k, label]) => (
                            <option key={k} value={k}>
                              {t(label)}
                            </option>
                          ))}
                        </Dropdown>
                      </Field>
                      <Field label={t('Libellé')} className="col-span-2 order-first">
                        <input className="form-input" value={entry.label} maxLength={200} onChange={(e) => setEntry({ ...entry, label: e.target.value })} placeholder={t('ex. Facture Bardeaux Québec')} />
                      </Field>
                      <Field label={t('Montant')}>
                        <NumberInput
                          className="form-input tnum"
                          wrapClassName="flex w-full"
                          inputMode="decimal"
                          value={entry.amount}
                          aria-invalid={!!amountErr}
                          onChange={(e) => {
                            setEntry({ ...entry, amount: e.target.value })
                            setAmountErr('')
                          }}
                          suffix="$"
                        />
                        {amountErr && <span role="alert" className="text-2xs font-semibold text-tone-critical-ink">{amountErr}</span>}
                      </Field>
                      <Field label={t('Date')}>
                        <input type="date" className="form-input" value={entry.date} max={TODAY} onChange={(e) => setEntry({ ...entry, date: e.target.value })} />
                      </Field>
                      <button type="submit" className="btn btn-sm btn-secondary h-10 col-span-2 sm:col-span-1 sm:col-start-2" disabled={busy}>
                        {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                        {t('Ajouter le coût')}
                      </button>
                    </form>
                  )}
                </div>
              </div>
              <div className="space-y-2">
                <div className="rounded-lg bg-sand p-3 space-y-1 text-sm tnum">
                  <div className="flex justify-between">
                    <span className="text-ink-mute">{data.final_amount ? t('Montant final') : t('Sous-total signé')}</span>
                    <span>{money(num(data.revenue), false)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-mute">{t('Coûts réels')}</span>
                    <span className="text-tone-critical-ink">− {money(num(data.total_costs), false)}</span>
                  </div>
                </div>
                <div className="rounded-lg bg-ink text-white p-3">
                  <p className="label-caps text-white/70">{t('Profit réel')}</p>
                  <p className="text-2xl font-semibold tnum">{money(profit, false)}</p>
                  {data.profit_pct !== null && <p className="text-xs text-white/70 tnum">{t('Marge réelle {p}', { p: pct(data.profit_pct) })}</p>}
                </div>
                {quote.costs && (
                  <div className="rounded-lg border border-hairline p-3 text-xs flex justify-between tnum">
                    <span className="text-ink-mute">{t('Écart vs estimé')}</span>
                    <span className={cn('font-semibold', profit >= estimated ? 'text-tone-good-ink' : 'text-tone-critical-ink')}>
                      {profit >= estimated ? '+' : '−'} {money(Math.abs(profit - estimated), false)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── #17 Work-order note ──────────────────────────────────────────────────────
export function ApiWorkOrderNote({ s }: { s: S }) {
  const { quote, run, readOnly } = s
  const saved = quote.work_order_note ?? ''
  const [value, setValue] = useState(saved)
  const base = useRef(saved)
  useEffect(() => {
    // A new value from the server replaces the field unless it is being edited.
    if (value === base.current) setValue(saved)
    base.current = saved
  }, [saved]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = value !== saved
  return (
    <div className="rounded-lg border border-data-4-edge bg-data-4/25 p-3 space-y-1.5">
      <label htmlFor={`work-order-note-${quote.id}`} className="flex items-center gap-1.5 label-caps text-data-4-ink">
        <ClipboardList className="w-3.5 h-3.5" />
        {t('Note pour le bon de travail')}
      </label>
      <textarea
        id={`work-order-note-${quote.id}`}
        className="form-input h-auto py-2 bg-white"
        rows={3}
        maxLength={5000}
        value={value}
        disabled={readOnly}
        onChange={(e) => setValue(e.target.value)}
        placeholder={t('Instructions de chantier : accès, stationnement, couleur, sortie des descentes…')}
      />
      <div className="flex items-center gap-2">
        <p className="text-2xs text-ink-mute flex-1">{t('Imprimée sur le bon de travail. Les notes internes n’y apparaissent jamais.')}</p>
        {dirty && (
          <>
            <button type="button" className="btn btn-xs btn-ghost" onClick={() => setValue(saved)}>
              {t('Annuler')}
            </button>
            <button type="button" className="btn btn-xs btn-primary" disabled={s.pending > 0} onClick={() => void run(() => api.updateQuote(quote.id, { work_order_note: value.trim() || null }), t('Note du bon de travail enregistrée'))}>
              {t('Enregistrer')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

// ── #18 Attached files ───────────────────────────────────────────────────────
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic'
const MAX_BYTES = 20 * 1024 * 1024
const ext = (a: ApiQuoteAttachment) => (a.mime_type === 'application/pdf' ? 'PDF' : (a.mime_type.split('/')[1] ?? '').toUpperCase().slice(0, 4))
const size = (b: string | number) => (num(b) >= 1048576 ? `${(num(b) / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(num(b) / 1024))} Ko`)

export function ApiAttachments({ s }: { s: S }) {
  const { quote, readOnly } = s
  const [list, setList] = useState<ApiQuoteAttachment[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let live = true
    api.listAttachments(quote.id).then(
      (l) => live && setList(l),
      (e) => {
        if (!live) return
        setList([])
        toast(errorMessage(e))
      },
    )
    return () => {
      live = false
    }
  }, [quote.id])
  const upload = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      if (f.size > MAX_BYTES) {
        toast(t('{name} : 20 Mo maximum.', { name: f.name }))
        continue
      }
      setUploading((n) => n + 1)
      try {
        const a = await api.uploadAttachment(quote.id, f)
        setList((l) => [...(l ?? []), a])
        toast(t('Fichier ajouté : {name}', { name: a.name }))
      } catch (e) {
        toast(errorMessage(e))
      } finally {
        setUploading((n) => n - 1)
      }
    }
    if (input.current) input.current.value = ''
  }
  const share = async (a: ApiQuoteAttachment) => {
    try {
      const next = await api.updateAttachment(quote.id, a.id, { share_with_client: !a.share_with_client })
      setList((l) => (l ?? []).map((x) => (x.id === a.id ? { ...x, ...next, url: next.url ?? x.url } : x)))
      toast(next.share_with_client ? t('Visible sur la page du client') : t('Retiré de la page du client'))
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const remove = async (a: ApiQuoteAttachment) => {
    if (!(await confirmAction({ title: t('Retirer ce fichier ?'), body: a.name, confirmLabel: t('Retirer'), danger: true }))) return
    try {
      await api.removeAttachment(quote.id, a.id)
      setList((l) => (l ?? []).filter((x) => x.id !== a.id))
      toast(t('Fichier retiré'))
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  return (
    <BuilderSection id="autres" title={t('Pièces jointes')}>
      <p className="text-xs text-ink-mute -mt-2 mb-3">{t('PDF ou images, 20 Mo max. « Client » : le fichier est offert sur la page du client (les courriels donnent le lien, jamais le fichier).')}</p>
      <div className="space-y-3">
        {list === null ? (
          <p className="text-xs text-ink-mute">{t('Chargement…')}</p>
        ) : (
          list.length > 0 && (
            <div className="rounded-lg border border-hairline divide-y divide-hairline">
              {list.map((a) => (
                <div key={a.id} className="px-3 py-2.5 flex items-center gap-3 text-sm">
                  <span className="text-2xs font-bold text-ink-mute bg-sand rounded px-1.5 py-0.5 shrink-0">{ext(a) || <FileText className="w-3 h-3" />}</span>
                  <span className="flex-1 min-w-0 truncate text-ink-secondary" title={a.name}>
                    {a.name}
                    <span className="text-2xs text-ink-mute ml-1.5">{size(a.size_bytes)}</span>
                  </span>
                  <label className="flex items-center gap-1.5 text-xs text-ink-mute whitespace-nowrap">
                    <input type="checkbox" checked={a.share_with_client} disabled={readOnly} onChange={() => void share(a)} className="accent-[var(--color-primary)]" />
                    {t('Client')}
                  </label>
                  {a.url && (
                    <a href={a.url} target="_blank" rel="noreferrer" className="p-1.5 rounded-md text-ink-mute hover:text-ink hover:bg-sand" aria-label={t('Ouvrir {name}', { name: a.name })}>
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  )}
                  {!readOnly && (
                    <button type="button" onClick={() => void remove(a)} className="p-1.5 rounded-md text-ink-faint hover:text-tone-critical-ink hover:bg-tone-critical-soft" aria-label={t('Retirer {name}', { name: a.name })}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )
        )}
        {!readOnly && (
          <>
            <input ref={input} type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
            <button
              type="button"
              className="w-full h-16 rounded-lg border-2 border-dashed border-hairline-strong flex items-center justify-center gap-2 text-sm font-semibold text-ink-mute hover:border-primary hover:text-primary-press"
              onClick={() => input.current?.click()}
              disabled={uploading > 0}
            >
              {uploading > 0 ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {uploading > 0 ? t('Téléversement…') : t('Ajouter un fichier')}
            </button>
          </>
        )}
      </div>
    </BuilderSection>
  )
}

// ── #19 Payments received ────────────────────────────────────────────────────
const METHODS: [PaymentMethod, string][] = [
  ['cheque', 'Chèque'],
  ['transfer', 'Virement'],
  ['card', 'Carte'],
  ['cash', 'Comptant'],
  ['financing', 'Financement'],
  ['other', 'Autre'],
]
const METHOD_LABEL = Object.fromEntries(METHODS) as Record<PaymentMethod, string>
const STEP_TONE = { paid: 'bg-tone-good-soft text-tone-good-ink', partial: 'bg-tone-warn-soft text-tone-warn-ink', due: 'bg-sand text-ink-mute' } as const
const STEP_LABEL = { paid: 'Payé', partial: 'Partiel', due: 'À recevoir' } as const

/** « Enregistrer un paiement »: balance, schedule steps (paid / partial / due), payments received and the form. */
export function ApiPaymentDialog({ s, onClose }: { s: S; onClose: () => void }) {
  const { quote, readOnly } = s
  const signed = !!quote.accepted_at
  const [data, setData] = useState<ApiPaymentSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState<{ amount: string; date: string; method: PaymentMethod; reference: string; note: string }>({ amount: '', date: TODAY, method: 'cheque', reference: '', note: '' })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    api.listPayments(quote.id).then(setData, (e) => toast(errorMessage(e)))
  }, [quote.id])
  const next = data?.schedule?.steps.find((x) => x.status !== 'paid')
  const call = async (fn: () => Promise<ApiPaymentSummary>, ok: string) => {
    setBusy(true)
    try {
      setData(await fn())
      toast(ok)
      return true
    } catch (e) {
      toast(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const m = parseMoney(f.amount)
    if (!m || num(m) <= 0) return toast(t('Montant invalide.'))
    if (!f.date) return toast(t('Entrez la date de réception.'))
    if (await call(() => api.addPayment(quote.id, { amount: m, received_on: f.date, method: f.method, reference: f.reference.trim() || null, note: f.note.trim() || null }), t('Paiement enregistré')))
      setF({ ...f, amount: '', reference: '', note: '' })
  }
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="payment-dialog-title">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full sm:max-w-2xl bg-white rounded-t-xl sm:rounded-xl shadow-float p-5 menu-in max-h-[92vh] overflow-y-auto space-y-4">
        <header className="flex items-start gap-3">
          <CircleDollarSign className="w-5 h-5 mt-0.5 text-ink-mute shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 id="payment-dialog-title" className="text-md font-semibold text-ink">
              {t('Paiements')}
            </h3>
            <p className="text-xs text-ink-mute mt-0.5 tnum">
              {quote.display_number} · {t('Total {amount}', { amount: money(num(quote.totals.total)) })}
            </p>
          </div>
          <button className="btn btn-sm btn-ghost px-2" onClick={onClose} aria-label={t('Fermer')}>
            <X className="w-4 h-4" />
          </button>
        </header>
        {!data ? (
          <p className="text-sm text-ink-mute">{t('Chargement…')}</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                [t('Total'), num(data.total_amount), 'text-ink'],
                [t('Reçu'), num(data.total_paid), 'text-tone-good-ink'],
                [t('Solde'), num(data.balance), num(data.balance) > 0 ? 'text-tone-critical-ink' : 'text-ink'],
              ].map(([label, v, tone]) => (
                <div key={label as string} className="rounded-lg bg-sand p-2.5">
                  <p className="text-2xs text-ink-mute">{label}</p>
                  <p className={cn('font-semibold tnum', tone as string)}>{money(v as number, false)}</p>
                </div>
              ))}
            </div>
            {data.schedule && (
              <div>
                <p className="label-caps mb-1.5">{data.schedule.name}</p>
                <div className="rounded-lg border border-hairline divide-y divide-hairline">
                  {data.schedule.steps.map((x, i) => (
                    <div key={i} className="px-3 py-2 flex items-center gap-2 text-sm">
                      <span className="flex-1 min-w-0 truncate">{x.label}</span>
                      <span className="text-xs text-ink-mute tnum">{pct(x.percent)}</span>
                      <span className="tnum w-24 text-right">{money(num(x.amount), false)}</span>
                      {(() => {
                        // QA #31: nothing is « paid » on a quote not signed, or on a $0 step, until money is received.
                        const st = x.status === 'paid' && num(x.paid) <= 0 && (!signed || num(x.amount) <= 0) ? 'due' : x.status
                        return <span className={cn('text-2xs font-semibold rounded px-1.5 py-0.5 w-20 text-center', STEP_TONE[st])}>{t(STEP_LABEL[st])}</span>
                      })()}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="label-caps mb-1.5">{t('Paiements reçus')}</p>
              {data.payments.length === 0 ? (
                <p className="text-xs text-ink-mute">{t('Aucun paiement reçu.')}</p>
              ) : (
                <div className="rounded-lg border border-hairline divide-y divide-hairline">
                  {data.payments.map((p) => (
                    <div key={p.id} className="px-3 py-2 flex items-center gap-2 text-sm">
                      <span className="text-xs text-ink-mute w-24 shrink-0">{shortDate(p.received_on)}</span>
                      <span className="flex-1 min-w-0 truncate">
                        {t(METHOD_LABEL[p.method])}
                        {p.reference && <span className="text-ink-mute"> · {p.reference}</span>}
                        {p.note && <span className="text-ink-mute"> · {p.note}</span>}
                      </span>
                      <span className="tnum font-semibold">{money(num(p.amount), false)}</span>
                      {!readOnly && (
                        <button
                          type="button"
                          className="p-1.5 rounded-md text-ink-faint hover:text-tone-critical-ink hover:bg-tone-critical-soft"
                          aria-label={t('Retirer ce paiement')}
                          disabled={busy}
                          onClick={async () => {
                            if (await confirmAction({ title: t('Retirer ce paiement ?'), body: `${shortDate(p.received_on)} · ${money(num(p.amount), false)}`, confirmLabel: t('Retirer'), danger: true }))
                              void call(() => api.removePayment(quote.id, p.id), t('Paiement retiré'))
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {readOnly ? null : !signed ? (
              <p className="text-xs text-ink-mute rounded-lg bg-sand p-3">{t('Les paiements s’enregistrent une fois la soumission signée.')}</p>
            ) : (
              <form onSubmit={submit} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end border-t border-hairline pt-4">
                <Field label={t('Montant')}>
                  <NumberInput className="form-input tnum" wrapClassName="flex w-full" inputMode="decimal" value={f.amount} placeholder={next ? String(num(next.amount) - num(next.paid)) : ''} onChange={(e) => setF({ ...f, amount: e.target.value })} suffix="$" autoFocus />
                </Field>
                <Field label={t('Reçu le')}>
                  <input type="date" className="form-input" value={f.date} max={TODAY} onChange={(e) => setF({ ...f, date: e.target.value })} />
                </Field>
                <Field label={t('Mode')}>
                  <Dropdown className="form-input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as PaymentMethod })}>
                    {METHODS.map(([k, label]) => (
                      <option key={k} value={k}>
                        {t(label)}
                      </option>
                    ))}
                  </Dropdown>
                </Field>
                <Field label={t('Référence')}>
                  <input className="form-input" value={f.reference} maxLength={100} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder={t('no de chèque…')} />
                </Field>
                <Field label={t('Note')} className="col-span-2 sm:col-span-3">
                  <input className="form-input" value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} />
                </Field>
                <button type="submit" className="btn btn-sm btn-primary h-10" disabled={busy}>
                  {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  {t('Enregistrer')}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
