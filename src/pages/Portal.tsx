import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, BadgePercent, LoaderCircle, CalendarClock, CalendarPlus, Check, ChevronDown, CircleHelp, Download, FileText, FileX, Hammer, Lock, Mail, MessageSquare, PenLine, Phone, Plus, Tablet, Wallet, X } from 'lucide-react'
import { RepAvatar } from '../components/ui'
import { Notice } from '../components/states'
import { companyById, fullName, repById, type Client } from '../data/mock'
import { REFUSAL_REASONS } from '../data/settings'
import { setQuoteStatus, signQuote, updateQuote, type QuoteRecord, type QuoteStatusRecord } from '../data/store'
import { API_MODE } from '../api/config'
import { errorMessage } from '../api/http'
import { REFUSAL_CHOICES, toNum } from '../api/mappers'
import * as api from '../api/endpoints'
import type { PortalAttachment } from '../api/endpoints'
import type { ApiCompanySettings, ApiQuote } from '../api/types'
import { changeStatus } from '../data/actions'
import { toast } from '../lib/toast'
import { cn, money } from '../lib/utils'
import { locale, t } from '../i18n'
import { PortalSection, SignaturePad, TermsAccordion } from './portal/parts'
import { htmlToPdf } from '../lib/quote-pdf'
import { CAA_LABEL, tierVideo } from '../data/quote-builder'
import {
  SIGNED_STATUSES,
  chosenOptions,
  depositStep,
  setAddonChoice,
  canCancel,
  cancellationDeadline,
  paymentSchedule,
  choicesOf,
  portalPricing,
  apiPortalPricing,
  apiPortalScope,
  portalScope,
  renoBudget,
  renoDescription,
  saveSignatureImage,
  setChoice,
  signatureImage,
  signatureOf,
  validUntil,
  type Pricing,
} from './portal/pricing'
import { PortalError, PortalFooter, PortalHeader, PortalNotFound, PortalSkeleton, companyInfo, formatSignedAt, portalHref, usePortalCompany, usePortalQuote, usePortalToken, useRestoreStaffLanguage } from './portal/shell'
import { useRefusalChoices } from '../data/refusal-reasons'
import { publicAccept, publicMessage, publicPdf, publicRefuse, publicSetAddon, publicSetCaa, type PortalExtras } from '../data/portal-public'
import { signedCopyPdf } from '../lib/signed-copy'
import { PaymentList, PriceTable, VideoLink } from './portal/blocks'

type Step = 'handoff' | 'review' | 'sign' | 'refuse'

/** Warranties shown to the client: the quote's own (API mode, once loaded), otherwise the company's usual ones. */
const warranties = (q: QuoteRecord, rbq: string, detail?: ApiQuote) =>
  detail
    ? [
        ...detail.warranties.map((w) => [w.group_name, w.option_label ?? w.custom_text].filter(Boolean).join(' · ')).filter(Boolean),
        ...(rbq ? [t('Licence RBQ {rbq}', { rbq })] : []),
      ]
    : q.company === 'toit'
    ? [t('GAF System Plus · 50 ans'), t("Main-d'œuvre · 10 ans"), t('Licence RBQ {rbq}', { rbq })]
    : q.company === 'sg'
      ? [t("Main-d'œuvre · 15 ans"), t('Gouttières sans joint formées sur place'), t('Licence RBQ {rbq}', { rbq })]
      : [t('Travaux exécutés par des menuisiers CCQ'), t('Plan de garantie des bâtiments résidentiels neufs (si applicable)'), t('Licence RBQ {rbq}', { rbq })]

/**
 * Client-facing quote portal: review, accept & sign, or decline (mockup: `f5`). Shows the real quote
 * for `:no`. `?mode=tablette` is the in-person signing mode the rep hands to the client.
 */
export default function Portal() {
  const { no } = useParams()
  const [params] = useSearchParams()
  const tablet = params.get('mode') === 'tablette'
  const { state, quote, client, retry, detail, reload, setDetail, token, extras } = usePortalQuote(no)
  const settings = usePortalCompany(quote?.company)
  if (state === 'loading') return <PortalSkeleton />
  if (state === 'error') return <PortalError onRetry={retry} />
  if (!quote || !client) return <PortalNotFound no={no} />
  // Opened from the client's link: no tablet hand-off (that is the rep's in-person mode).
  return <PortalQuote key={quote.id} q={quote} client={client} tablet={tablet && !token} detail={detail} settings={settings} reload={reload} token={token} setDetail={setDetail} extras={extras} />
}

function PortalQuote({ q, client, tablet, detail, settings, reload, token, setDetail, extras }: { q: QuoteRecord; client: Client; tablet: boolean; detail?: ApiQuote; settings: ApiCompanySettings | null; reload: () => Promise<void>; token?: string; setDetail: (d: ApiQuote) => void; extras?: PortalExtras }) {
  const rep = repById(q.repId)
  const choices = choicesOf(q)
  const [step, setStep] = useState<Step>(tablet ? 'handoff' : 'review')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([q.company === 'toit' ? "Bardeaux d'asphalte" : '']))
  // On the tablet the rep hands over a form already addressed to the client: the name is filled in (still editable).
  const [name, setName] = useState(() => (tablet ? fullName(client) : ''))
  const [signed, setSigned] = useState(false)
  const [image, setImage] = useState<string>()
  const [agreed, setAgreed] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [justSigned, setJustSigned] = useState(false)
  const [justRefused, setJustRefused] = useState(false)
  const [busy, setBusy] = useState(false)

  const isSigned = SIGNED_STATUSES.includes(q.status)
  const isClosed = q.status === 'Refusé'
  // API mode: prices, scope, protection plans and optional add-ons from the quote on the server (never this device's
  // draft). Totals are the server's: after a choice the page re-renders from the quote the server sends back.
  const server = API_MODE && detail ? detail : null
  const apiPlans = server ? server.addons.filter((a) => a.option_group) : null
  const apiOptions = server ? server.addons.filter((a) => !a.option_group && a.is_client_selectable) : null
  const pricing = server ? apiPortalPricing(server, q.workType) : portalPricing(q)
  // Refusal reasons: the company's (value = key) — sent with the client's link, read for the staff preview.
  const staffReasons = useRefusalChoices(server && !token ? [server.company_id] : [])
  const refusalChoices: { value: string; label: string }[] = !API_MODE
    ? REFUSAL_REASONS.filter((r) => r !== 'Pas de réponse du client').map((r) => ({ value: r, label: r }))
    : (token ? extras?.refusalReasons : undefined)?.map((r) => ({ value: r.key, label: r.label }))
      ?? (token ? REFUSAL_CHOICES.map((r) => ({ value: r, label: r })) : staffReasons.map((r) => ({ value: r.key, label: r.label })))
  const { included, exclusions, toVerify = [] } = server ? apiPortalScope(server) : { ...portalScope(q), toVerify: [] as string[] }
  // The work address: the quote's site on the server, else the client's address (parts left out when empty).
  const siteAddress = (server
    ? [[server.site_civic_number, server.site_street].filter(Boolean).join(' '), server.site_city]
    : [[client.no, client.street].filter(Boolean).join(' '), client.city]
  ).filter(Boolean).join(', ')
  /** Includes or leaves out one add-on: the client's link through its token (the quote comes back), staff through the quote. */
  const setAddon = async (id: string, on: boolean) => {
    if (!server) return
    if (token) setDetail((await publicSetAddon(token, id, on)).detail)
    // QA #39: the staff preview is read-only; the client's choices are made on their own link (or on the tablet).
    else if (!tablet) toast(t('Aperçu client : rien n’est enregistré. Le client fait ce choix depuis son lien.'))
    else {
      await api.editAddon(server.id, id, { is_included: on })
      await reload()
    }
  }
  /** CAA-Québec member number: the client's link through its token, staff (preview) on the quote. */
  const setCaa = async (member: string | null) => {
    if (!server) return
    if (token) setDetail((await publicSetCaa(token, member)).detail)
    // QA #39: read-only preview (staff set the CAA number on the quote's Price tab); the tablet saves it.
    else if (!tablet) toast(t('Aperçu client : rien n’est enregistré. Le client fait ce choix depuis son lien.'))
    else {
      await api.updateQuote(server.id, { caa_member_number: member })
      await reload()
    }
  }
  // Offered when the company has a CAA rate (or the quote already carries a member number).
  const caaPct = settings?.caa_discount_pct ?? server?.caa_discount_pct ?? null
  const caaOffered = !!server && (caaPct != null || !!server.caa_member_number)
  const company = companyInfo(q.company, settings)
  const companyPhone = company.phone
  const rbq = company.rbq

  // Not signed yet: the quote's PDF as the server renders it (the same page as the quote's « Envoi » tab), saved as a
  // file. Demo mode (no server): the browser's print dialog. A signed quote has its own signed copy (copie-signee).
  const [pdfBusy, setPdfBusy] = useState(false)
  const downloadPdf = async () => {
    if (token) {
      // Client's link: the PDF that was sent to them (signed link, opened in a new tab).
      if (pdfBusy) return
      const win = window.open('', '_blank')
      setPdfBusy(true)
      try {
        const url = await publicPdf(token)
        if (win) win.location.href = url
        else window.location.href = url
      } catch (e) {
        win?.close()
        toast(errorMessage(e))
      } finally {
        setPdfBusy(false)
      }
      return
    }
    if (!API_MODE || !detail) return window.print()
    if (pdfBusy) return
    setPdfBusy(true)
    try {
      const pdf = await htmlToPdf(await api.documentHtml(detail.id, { kind: 'client_quote' }))
      const url = URL.createObjectURL(pdf)
      const a = document.createElement('a')
      a.href = url
      a.download = `${t('Soumission')} ${q.no}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setPdfBusy(false)
    }
  }

  const goTo = (next: Step, anchor?: string) => {
    setStep(next)
    window.setTimeout(() => (anchor ? document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' }) : window.scrollTo({ top: 0, behavior: 'smooth' })), 30)
  }

  const sign = async () => {
    // Tier / CAA choices are already on the quote (setGutterChoice keeps quote.amount in sync).
    saveSignatureImage(q.id, image)
    if (token) {
      // Client's link: POST /portal/<token>/accept with the name and the drawn signature (kept on the server).
      if (!image) return
      setBusy(true)
      try {
        const r = await publicAccept(token, name.trim(), image, t("J'accepte la soumission {no} et les termes et conditions.", { no: q.no }))
        setDetail(r.detail)
        updateQuote(q.id, { signature: { name: name.trim(), at: r.detail.accepted_at ?? new Date().toISOString(), ip: '', device: 'portal' } })
      } catch (e) {
        toast(errorMessage(e))
        return
      } finally {
        setBusy(false)
      }
    } else if (API_MODE) {
      // POST /quotes/:id/accept (no body). The drawn signature and the name stay on this device, for display only.
      setBusy(true)
      try {
        await changeStatus(q.id, 'Signé', image ? { signer: { name: name.trim(), image, consent: t("J'accepte la soumission {no} et les termes et conditions.", { no: q.no }), inPerson: tablet } } : {})
        updateQuote(q.id, { signature: { name: name.trim(), at: new Date().toISOString(), ip: '', device: tablet ? 'tablet' : 'portal' } })
      } catch (e) {
        toast(errorMessage(e))
        return
      } finally {
        setBusy(false)
      }
    } else signQuote(q.id, name.trim(), tablet ? 'tablet' : 'portal')
    setJustSigned(true)
    window.scrollTo({ top: 0 })
  }

  const refuse = async () => {
    if (!reason) return
    if (token) {
      setBusy(true)
      try {
        setDetail((await publicRefuse(token, reason, comment)).detail)
      } catch (e) {
        toast(errorMessage(e))
        return
      } finally {
        setBusy(false)
      }
    } else if (API_MODE) {
      // POST /quotes/:id/refuse { reason (backend enum), comment }.
      setBusy(true)
      try {
        await changeStatus(q.id, 'Refusé', { reason, comment: comment.trim() || undefined })
      } catch (e) {
        toast(errorMessage(e))
        return
      } finally {
        setBusy(false)
      }
    } else {
      setQuoteStatus(q.id, 'Refusé', { reason })
      const patch: Partial<QuoteStatusRecord> = { refusalComment: comment.trim() || undefined }
      updateQuote(q.id, patch)
    }
    setJustRefused(true)
    window.scrollTo({ top: 0 })
  }

  const big = tablet // larger type for in-person signing

  // ── Closed / signed states ──
  if (isClosed)
    return (
      <Shell q={q} tablet={tablet}>
        <ClosedPanel q={q} justRefused={justRefused} phone={companyPhone} />
      </Shell>
    )
  if (isSigned)
    return (
      <Shell q={q} tablet={tablet}>
        {tablet && justSigned ? <HandBackPanel q={q} client={client} total={pricing.total} /> : <AcceptedPanel q={q} client={client} pricing={pricing} acceptedAt={detail?.accepted_at ?? undefined} detail={detail} extras={extras} />}
      </Shell>
    )
  if (step === 'handoff')
    return (
      <Shell q={q} tablet>
        <HandOffPanel q={q} client={client} onStart={() => goTo('review')} />
      </Shell>
    )

  const signDisabled = !name.trim() || !signed || !agreed
  // QA #3: a quote with no price can't be signed (the server refuses it): no sign button, and the client is told why.
  const noPrice = pricing.total <= 0

  return (
    <Shell q={q} tablet={tablet} padBottom={!tablet}>
      <section className="rounded-2xl bg-ink text-white p-5 md:p-8">
        <div className="grid md:grid-cols-[1fr_auto] gap-6 items-end">
          <div>
            <p className="eyebrow text-white/60 mb-2">{t('Soumission {no}', { no: q.no })}</p>
            <h1 className={cn('font-semibold tracking-tight text-white', big ? 'text-4xl md:text-5xl' : 'text-3xl md:text-4xl')}>
              {t('Bonjour {first}, voici votre', { first: client.first })} <em className="accent-serif">{t('soumission')}</em>.
            </h1>
            <p className={cn('text-white/70 mt-3', big ? 'text-lg' : 'text-md')}>
              {[t(q.workType), siteAddress].filter(Boolean).join(' · ')}
            </p>
          </div>
          {rep && !tablet && (
            <div className="flex items-center gap-3 bg-white/10 rounded-xl p-3 md:p-4">
              <RepAvatar id={rep.id} className="w-12 h-12 text-base" />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{rep.name}</p>
                <div className="flex gap-1.5 mt-2">
                  {rep.phone && (
                    <a href={`tel:${rep.phone.replace(/\D/g, '')}`} className="h-8 px-2.5 rounded-md bg-white text-ink text-xs font-semibold inline-flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" />
                      {t('Appeler')}
                    </a>
                  )}
                  <MessageRep rep={rep} token={token} className="h-8 px-2.5 rounded-md bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5" />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      <div className={cn('grid gap-5 items-start', !tablet && 'lg:grid-cols-[1fr_320px]')}>
        <div className="space-y-5 min-w-0">
          {q.company === 'reno' && <RenoDescription q={q} client={client} sections={included.map((s) => s.name)} />}

          <PortalSection title={t('Prix')}>
            <PriceTable pricing={pricing} big={big} />
            {noPrice && (
              <p className={cn('mt-4 rounded-lg bg-tone-warn-soft text-tone-warn-ink px-3.5 py-3', big ? 'text-md' : 'text-sm')}>
                {t('Cette soumission n’a pas encore de prix : elle ne peut pas être signée. Votre représentant vous enverra la version finale.')}
              </p>
            )}
          </PortalSection>

          {(pricing.tiers || (apiPlans && apiPlans.length > 0)) && (
            <PortalSection title={t('Choisissez votre protection')} kicker={t('Options')}>
              <p className="text-sm text-ink-mute -mt-2 mb-4">{t('Le prix total se met à jour selon votre choix.')}</p>
              {apiPlans ? (
                <ApiPlanChoices plans={apiPlans} big={big} locked={isSigned || isClosed} onSet={setAddon} />
              ) : (
              <div className="grid sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label={t('Protection des gouttières')}>
                {(pricing.tiers ?? []).map((tier) => {
                  const on = pricing.tier?.id === tier.id
                  return (
                    <div key={tier.id} className={cn('rounded-xl border transition-colors flex flex-col', on ? 'border-primary bg-primary-wash ring-1 ring-primary' : 'border-hairline-strong bg-white hover:bg-sand')}>
                      <button role="radio" aria-checked={on} onClick={() => setChoice(q, { tier: tier.id })} className="text-left p-3.5 pb-2 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn('font-semibold', big ? 'text-md' : 'text-sm')}>{t(tier.label)}</span>
                          <span className={cn('w-5 h-5 rounded-full border flex items-center justify-center shrink-0', on ? 'bg-primary border-primary text-white' : 'border-hairline-strong')}>{on && <Check className="w-3 h-3" />}</span>
                        </span>
                        <span className="block text-xs text-ink-mute mt-1">{t(tier.detail)}</span>
                        <span className="block text-sm font-semibold tnum mt-2">{tier.price ? `+ ${money(tier.price)}` : t('Inclus')}</span>
                      </button>
                      {tierVideo(tier) && <VideoLink url={tierVideo(tier)!} title={t(tier.label)} className="px-3.5 pb-3" />}
                    </div>
                  )
                })}
              </div>
              )}
              {/* CAA, demo mode (with the server: ApiCaaBox, its own section). */}
              {!API_MODE && (
              <div className="mt-5 rounded-xl border border-hairline p-4">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" checked={!!choices.caa} onChange={(e) => setChoice(q, { caa: e.target.checked })} className="w-5 h-5 mt-0.5 accent-[var(--color-primary)] shrink-0" />
                  <span className="min-w-0">
                    <span className={cn('flex items-center gap-1.5 font-semibold', big ? 'text-md' : 'text-sm')}>
                      <BadgePercent className="w-4 h-4 text-tone-good" />
                      {t(CAA_LABEL)}
                    </span>
                    <span className="block text-xs text-ink-mute mt-0.5">
                      {t('Rabais de 3 % sur le prix avant taxes (maximum 100 $) pour les membres CAA-Québec. Les taxes sont calculées sur le prix réduit. La carte de membre valide sera vérifiée le jour des travaux.')}
                    </span>
                  </span>
                  {choices.caa && <span className="ml-auto text-sm font-semibold tnum text-tone-good-ink whitespace-nowrap">− {money(pricing.caaDiscount)}</span>}
                </label>
                {choices.caa && (
                  <label className="flex flex-col gap-1 mt-3 pl-8">
                    <span className="label-caps">{t('No de membre CAA (facultatif)')}</span>
                    <input value={choices.caaNo ?? ''} onChange={(e) => setChoice(q, { caaNo: e.target.value })} inputMode="numeric" className="form-input max-w-xs" />
                  </label>
                )}
              </div>
              )}
            </PortalSection>
          )}

          {server && caaOffered && (
            <PortalSection title={t('Rabais CAA-Québec')} kicker={t('Options')}>
              <ApiCaaBox detail={server} pct={caaPct} max={settings?.caa_discount_max ?? server.caa_discount_max ?? null} big={big} locked={isSigned || isClosed} onSave={setCaa} preview={!token && !tablet} />
            </PortalSection>
          )}

          {apiOptions && apiOptions.length > 0 && (
            <PortalSection title={t('Ajouts optionnels')} kicker={t('Options')}>
              <p className="text-sm text-ink-mute -mt-2 mb-4">{t('Ajoutez ou retirez ces travaux : le prix total se met à jour.')}</p>
              <ApiOptionToggles options={apiOptions} big={big} locked={isSigned || isClosed} onSet={setAddon} />
            </PortalSection>
          )}

          {!server && choices.options.length > 0 && (
            <PortalSection title={t('Ajouts optionnels')} kicker={t('Options')}>
              <p className="text-sm text-ink-mute -mt-2 mb-4">{t('Ajoutez ou retirez ces travaux : le prix total se met à jour.')}</p>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {choices.options.map((a) => (
                  <button
                    key={a.id}
                    role="switch"
                    aria-checked={!!a.chosen}
                    onClick={() => setAddonChoice(q.id, a.id, !a.chosen)}
                    className={cn('text-left rounded-xl border p-3.5 transition-colors', a.chosen ? 'border-primary bg-primary-wash ring-1 ring-primary' : 'border-hairline-strong bg-white hover:bg-sand')}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className={cn('font-semibold', big ? 'text-md' : 'text-sm')}>{t(a.desc)}</span>
                      <span className={cn('w-5 h-5 rounded-md border flex items-center justify-center shrink-0', a.chosen ? 'bg-primary border-primary text-white' : 'border-hairline-strong')}>{a.chosen ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3 text-ink-mute" />}</span>
                    </span>
                    <span className="block text-xs text-ink-mute mt-1">{t(a.addonId === 'soffit' ? 'Soffite ventilé en aluminium sur toute la longueur des gouttières' : a.addonId === 'fascia' ? 'Fascia recouvert d’aluminium agencé sur toute la longueur des gouttières' : a.desc)}</span>
                    <span className="block text-sm font-semibold tnum mt-2">
                      + {money(a.price)}
                      {a.chosen && <span className="ml-2 text-2xs font-semibold text-tone-good-ink">{t('Ajouté')}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </PortalSection>
          )}

          {/* Built from the cost lines, which the client page does not receive from the server: demo only. */}
          {q.company === 'reno' && !server && (
            <PortalSection title={t('Budget par catégorie')}>
              <BudgetBars rows={renoBudget(q, pricing.subtotal)} total={pricing.subtotal} />
              <p className="text-xs text-ink-mute mt-3">{t('Montants avant taxes. La répartition est indicative; le prix total est ferme.')}</p>
            </PortalSection>
          )}

          {(included.length > 0 || exclusions.length > 0 || toVerify.length > 0) && (
          <PortalSection title={q.company === 'reno' ? t('Travaux prévus') : t('Ce qui est inclus')}>
            <div className="divide-y divide-hairline border-y border-hairline">
              {included.map((s) => {
                const open = expanded.has(s.name)
                return (
                  <div key={s.name}>
                    <button
                      onClick={() =>
                        setExpanded((prev) => {
                          const next = new Set(prev)
                          if (next.has(s.name)) next.delete(s.name)
                          else next.add(s.name)
                          return next
                        })
                      }
                      className="w-full flex items-center gap-3 py-3 text-left"
                      aria-expanded={open}
                    >
                      <span className="w-6 h-6 rounded-full bg-tone-good-soft text-tone-good-ink flex items-center justify-center shrink-0">
                        <Check className="w-3.5 h-3.5" />
                      </span>
                      <span className={cn('flex-1 font-semibold', big ? 'text-md' : 'text-sm')}>{t(s.name)}</span>
                      <span className="text-2xs text-ink-mute tnum">{s.lines.length}</span>
                      <ChevronDown className={cn('w-4 h-4 text-ink-mute transition-transform', open && 'rotate-180')} />
                    </button>
                    {open && (
                      <ul className="pb-3 pl-9 space-y-1.5">
                        {s.lines.map((l) => (
                          <li key={l} className={cn('text-ink-secondary flex gap-2', big ? 'text-md' : 'text-sm')}>
                            <span className="w-1 h-1 rounded-full bg-ink-faint mt-2 shrink-0" />
                            {l}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
            {toVerify.length > 0 && (
              <div className="mt-4 rounded-lg border border-tone-warn-ink/30 bg-tone-warn-soft px-3.5 py-3">
                <p className={cn('font-semibold text-tone-warn-ink flex items-center gap-2', big ? 'text-md' : 'text-sm')}>
                  <CircleHelp className="w-4 h-4 shrink-0" />
                  {t('À vérifier sur place')}
                </p>
                <p className="text-xs text-ink-mute mt-0.5">{t('Ces éléments seront confirmés lors de l’inspection ; ils ne sont pas inclus tant qu’ils ne sont pas vérifiés.')}</p>
                <ul className="mt-2 space-y-1">
                  {toVerify.map((l) => (
                    <li key={l} className={cn('text-ink-secondary flex gap-2', big ? 'text-md' : 'text-sm')}>
                      <span className="w-1 h-1 rounded-full bg-ink-faint mt-2 shrink-0" />
                      {l}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {exclusions.length > 0 && (
              <p className="mt-4 text-xs text-ink-mute">
                <span className="font-semibold text-ink-secondary">{t('Exclus :')}</span> {exclusions.join(' · ')}
              </p>
            )}
          </PortalSection>
          )}

          <div className="grid md:grid-cols-2 gap-5">
            <PortalSection title={t('Garanties')}>
              <ul className="space-y-2.5 text-sm text-ink-secondary">
                {warranties(q, rbq, detail).map((w) => (
                  <li key={w} className="flex gap-2">
                    <Check className="w-4 h-4 text-tone-good mt-0.5 shrink-0" />
                    {w}
                  </li>
                ))}
              </ul>
            </PortalSection>
            <PortalSection title={t('Paiements')}>
              <PaymentList q={q} total={pricing.total} detail={server ?? undefined} />
            </PortalSection>
          </div>
          <SharedFiles files={extras?.attachments} />

          {tablet && step === 'review' && !noPrice && (
            <button onClick={() => goTo('sign', 'signer')} className="btn btn-lg btn-primary w-full h-14 text-lg">
              <PenLine className="w-5 h-5" />
              {t('Passer à la signature · {total}', { total: money(pricing.total) })}
            </button>
          )}

          {step === 'sign' && !noPrice && (
            <PortalSection id="signer" title={t('Accepter la soumission')} className="border-2 border-primary">
              <div className="space-y-4">
                <TermsAccordion text={settings?.terms_and_conditions} />
                <label className="flex flex-col gap-1">
                  <span className="label-caps">{t('Nom complet')}</span>
                  <input id="sign-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={fullName(client)} autoComplete="name" className={cn('form-input', big && 'h-14 text-lg')} />
                </label>
                <div>
                  <span className="label-caps block mb-1">{t('Signature')}</span>
                  <SignaturePad onChange={setSigned} onImage={setImage} className={big ? 'h-72' : undefined} large={big} />
                </div>
                <label className={cn('flex items-start gap-2.5 text-ink-secondary', big ? 'text-md' : 'text-sm')}>
                  <input id="sign-agree" type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="w-5 h-5 mt-0.5 accent-[var(--color-primary)] shrink-0" />
                  {t("J'accepte la soumission {no} et les termes et conditions.", { no: q.no })}
                </label>
                {/* The backend records the date and time of the acceptance, not an IP address. */}
                {!tablet && !API_MODE && (
                  <p className="text-2xs text-ink-mute flex items-center gap-1.5">
                    <Lock className="w-3 h-3" />
                    {t('Votre nom, la date, l’heure et votre adresse IP seront enregistrés avec la signature.')}
                  </p>
                )}
                <button disabled={signDisabled || busy} onClick={() => void sign()} className={cn('btn btn-lg btn-primary w-full', big && 'h-14 text-lg')}>
                  {t('Accepter et signer')} · {money(pricing.total)}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </PortalSection>
          )}

          {step === 'refuse' && !tablet && (
            <PortalSection id="refuser" title={t('Refuser la soumission')}>
              <div className="flex flex-wrap gap-2">
                {refusalChoices.map((r) => (
                  <button
                    key={r.value}
                    onClick={() => setReason(r.value)}
                    aria-pressed={reason === r.value}
                    className={cn('h-9 px-3.5 rounded-full text-sm font-semibold border transition-colors', reason === r.value ? 'bg-ink text-white border-ink' : 'bg-white border-hairline-strong text-ink-secondary hover:bg-sand')}
                  >
                    {t(r.label)}
                  </button>
                ))}
              </div>
              <label className="flex flex-col gap-1 mt-4">
                <span className="label-caps">{t('Commentaire (facultatif)')}</span>
                <textarea id="refuse-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} className="form-input h-auto py-2.5" />
              </label>
              <div className="flex flex-wrap justify-end gap-2 mt-4">
                <button onClick={() => goTo('review')} className="btn btn-sm btn-ghost">
                  {t('Annuler')}
                </button>
                <button disabled={!reason || busy} onClick={() => void refuse()} className="btn btn-sm btn-dark">
                  {t('Envoyer ma réponse')}
                </button>
              </div>
            </PortalSection>
          )}
        </div>

        {!tablet && (
          <aside className="hidden lg:block sticky top-24">
            <div className="bg-white rounded-2xl shadow-elevated p-5">
              <p className="label-caps">{t('Total')}</p>
              <p className="text-3xl font-semibold tnum tracking-tight mt-1">{money(pricing.total)}</p>
              {pricing.caaDiscount > 0 && <p className="text-xs font-semibold text-tone-good-ink tnum">{t('Rabais CAA inclus : −{amount}', { amount: money(pricing.caaDiscount) })}</p>}
              <p className="text-xs text-ink-mute">{t("taxes incluses · valide jusqu'au {date}", { date: validUntil(q).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) })}</p>
              {step !== 'sign' && !noPrice && (
                <button onClick={() => goTo('sign', 'signer')} className="btn btn-lg btn-primary w-full mt-5">
                  <PenLine className="w-4 h-4" />
                  {t('Accepter et signer')}
                </button>
              )}
              <button onClick={() => void downloadPdf()} disabled={pdfBusy} className="btn btn-sm btn-ghost w-full mt-2">
                {pdfBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                {t('Télécharger le PDF')}
              </button>
              <button onClick={() => goTo('refuse', 'refuser')} className="w-full mt-1 text-xs text-ink-mute hover:text-ink underline underline-offset-2">
                {t('Refuser la soumission')}
              </button>
            </div>
          </aside>
        )}
      </div>

      {!tablet && (step === 'review' || step === 'sign') && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-hairline px-4 py-3 shadow-float print:hidden">
          <div className="flex items-center justify-between gap-3 max-w-5xl mx-auto">
            <div className="min-w-0">
              <p className="text-2xs text-ink-mute">{t('Total · taxes incluses')}</p>
              <p className="text-lg font-semibold tnum leading-tight">{money(pricing.total)}</p>
              {pricing.caaDiscount > 0 && <p className="text-2xs font-semibold text-tone-good-ink tnum">{t('Rabais CAA inclus : −{amount}', { amount: money(pricing.caaDiscount) })}</p>}
              {step === 'review' && (
                <button onClick={() => goTo('refuse', 'refuser')} className="text-2xs text-ink-mute underline underline-offset-2">
                  {t('Refuser')}
                </button>
              )}
            </div>
            {noPrice ? null : step === 'review' ? (
              <button onClick={() => goTo('sign', 'signer')} className="btn btn-md btn-primary">
                <PenLine className="w-4 h-4" />
                {t('Accepter et signer')}
              </button>
            ) : (
              <button onClick={() => document.getElementById('signer')?.scrollIntoView({ behavior: 'smooth' })} className="btn btn-md btn-dark">
                {t('Continuer')}
              </button>
            )}
          </div>
        </div>
      )}
    </Shell>
  )
}

/** Page frame of the portal; tablet mode hides the contact chrome. */
function Shell({ q, tablet, padBottom, children }: { q: QuoteRecord; tablet: boolean; padBottom?: boolean; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-sand font-sans text-ink">
      <PortalHeader company={q.company} bare={tablet} />
      <main className={cn('max-w-5xl mx-auto px-4 md:px-6 py-6 md:py-10 space-y-5', padBottom ? 'pb-32 md:pb-12' : 'pb-12')}>
        {children}
        {!tablet && <PortalFooter company={q.company} />}
      </main>
    </div>
  )
}

/** Rénovations: project description. */
function RenoDescription({ q, client, sections }: { q: QuoteRecord; client: Client; sections: string[] }) {
  // The rep's own description from the builder (written in the client's language); a summary otherwise.
  const written = renoDescription(q)
  return (
    <PortalSection title={t('Description du projet')}>
      {written ? (
        <p className="text-md text-ink-secondary leading-relaxed whitespace-pre-line">{written}</p>
      ) : (
      <p className="text-md text-ink-secondary leading-relaxed">
        {t('Projet de {work} au {address}, {city}. Les travaux comprennent : {sections}.', {
          work: t(q.workType).toLowerCase(),
          address: `${client.no}, ${client.street}`,
          city: client.city,
          sections: sections.map((s) => t(s).toLowerCase()).join(', '),
        })}
      </p>
      )}
      <p className="text-sm text-ink-mute mt-3">{t("Le chantier est coordonné par un gestionnaire de projet du début à la fin. Les plans et permis sont à la charge du client, sauf mention contraire.")}</p>
    </PortalSection>
  )
}

function BudgetBars({ rows, total }: { rows: { cat: string; amount: number }[]; total: number }) {
  return (
    <ul className="space-y-3">
      {rows.map((r, i) => (
        <li key={r.cat}>
          <div className="flex justify-between gap-3 text-sm">
            <span className="font-semibold">{t(r.cat)}</span>
            <span className="tnum font-semibold">{money(r.amount, false)}</span>
          </div>
          <div className="h-2 rounded-full bg-sand mt-1.5 overflow-hidden">
            <div className={cn('h-full rounded-full', ['bg-data-7-ink', 'bg-data-5-ink', 'bg-data-6-ink', 'bg-data-3-ink', 'bg-data-1-ink'][i % 5])} style={{ width: `${total ? (r.amount / total) * 100 : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Tablet mode: the rep hands the device to the client. */
function HandOffPanel({ q, client, onStart }: { q: QuoteRecord; client: Client; onStart: () => void }) {
  const rep = repById(q.repId)
  return (
    <section className="rounded-2xl bg-white shadow-card p-8 md:p-14 text-center">
      <span className="w-20 h-20 rounded-full bg-primary-wash text-primary mx-auto flex items-center justify-center">
        <Tablet className="w-10 h-10" />
      </span>
      <p className="eyebrow text-ink-mute mt-6">{t('Remettre la tablette au client')}</p>
      <h1 className="text-4xl md:text-5xl font-semibold tracking-tight mt-3">{t('Bonjour {first}!', { first: client.first })}</h1>
      <p className="text-lg text-ink-mute mt-3 max-w-xl mx-auto">
        {t('{rep} vous invite à consulter la soumission {no} et à la signer directement sur cette tablette.', { rep: rep?.first ?? '', no: q.no })}
      </p>
      <button onClick={onStart} className="btn btn-lg btn-primary h-14 px-8 text-lg mt-8">
        {t('Consulter ma soumission')}
        <ArrowRight className="w-5 h-5" />
      </button>
    </section>
  )
}

/** Tablet mode, after signing: give the device back to the rep. */
function HandBackPanel({ q, client, total }: { q: QuoteRecord; client: Client; total: number }) {
  const restore = useRestoreStaffLanguage()
  const sig = signatureOf(q, fullName(client))
  const at = formatSignedAt(sig.at, locale())
  const rep = repById(q.repId)
  return (
    <section className="rounded-2xl bg-white shadow-card p-8 md:p-14 text-center">
      <span className="w-20 h-20 rounded-full bg-tone-good text-white mx-auto flex items-center justify-center">
        <Check className="w-10 h-10" />
      </span>
      <h1 className="text-4xl md:text-5xl font-semibold tracking-tight mt-6">
        {t('Merci {first}, c’est signé!', { first: client.first })}
      </h1>
      {/* With the backend no copy is e-mailed on acceptance: the claim is demo only. */}
      {!API_MODE && <p className="text-lg text-ink-mute mt-3 max-w-xl mx-auto">{t('Une copie signée vous a été envoyée par courriel à {email}.', { email: client.email })}</p>}
      <div className="mt-10 rounded-2xl bg-ink text-white p-6 md:p-8 max-w-xl mx-auto">
        <p className="text-2xl font-semibold">{t('Rendre la tablette au représentant')}</p>
        <p className="text-white/70 mt-2">{t('{rep}, la soumission {no} est signée ({total}) et le suivi automatique est arrêté.', { rep: rep?.first ?? '', no: q.no, total: money(total) })}</p>
        <p className="text-white/60 text-sm mt-1">{t('Signé par {name} le {date} à {time}', { name: sig.name, date: at.date, time: at.time })}</p>
        <div className="flex flex-wrap justify-center gap-2 mt-6">
          <Link to={`/soumissions/${q.id}`} onClick={restore} className="btn btn-md bg-white text-ink hover:bg-white/90">
            {t('Retour à la soumission')}
          </Link>
          <Link to={portalHref(undefined, q.no, '/copie-signee')} className="btn btn-md bg-white/15 text-white hover:bg-white/25">
            <Download className="w-4 h-4" />
            {t('Copie signée')}
          </Link>
        </div>
      </div>
    </section>
  )
}

/**
 * « Ajouter un rappel »: a calendar file (.ics) with a reminder for tomorrow 9 h about the signed quote (deposit, who
 * to call). Phones open it in their calendar app (« Add to Calendar » on an iPhone); computers download it.
 */
function addReminderToCalendar({ no, company, details }: { no: string; company: string; details: string[] }) {
  const pad = (n: number) => String(n).padStart(2, '0')
  // Floating local time: 9 h on the phone's own clock.
  const stamp = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`
  const start = new Date()
  start.setDate(start.getDate() + 1)
  start.setHours(9, 0, 0, 0)
  const end = new Date(start.getTime() + 15 * 60_000)
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')
  const now = new Date()
  const utc = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  const title = t('Soumission {no} · {company}', { no, company })
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hillman Centrale//Portail//FR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${no}-${now.getTime()}@hillman-centrale`,
    `DTSTAMP:${utc}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(details.join('\n'))}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(title)}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `rappel-${no}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Confirmation after signing, also shown when a signed quote's link is opened again (PDF item 6). */
function AcceptedPanel({ q, client, pricing, acceptedAt, detail, extras }: { q: QuoteRecord; client: Client; pricing: Pricing; acceptedAt?: string; detail?: ApiQuote; extras?: PortalExtras }) {
  const token = usePortalToken()
  const [pdfBusy, setPdfBusy] = useState(false)
  // API mode: without a signature drawn on this device, the server's acceptance time.
  const sig = !q.signature && acceptedAt ? { ...signatureOf(q, fullName(client)), at: acceptedAt } : signatureOf(q, fullName(client))
  const at = formatSignedAt(sig.at, locale())
  const rep = repById(q.repId)
  const coordinator = API_MODE ? undefined : repById('hpe')
  const schedule = paymentSchedule(q, pricing.total, API_MODE ? detail : undefined)
  const deposit = depositStep(schedule)
  // API mode: accepting on the client's link e-mails a confirmation (link to the signed copy + the payment terms).
  // Only an acceptance on the client's own link sends it (not one recorded at the office).
  const mailed = API_MODE ? !!client.email && (detail?.accepted_via ? detail.accepted_via === 'client_portal' : !!token) : true
  const termsMailed = API_MODE ? mailed && !!detail?.payment_terms?.trim() : true
  const payNote = (fr: string, vars?: Record<string, string | number>) =>
    API_MODE ? [t(fr, vars), termsMailed ? t('Les modalités de paiement sont aussi dans le courriel de confirmation.') : ''].filter(Boolean).join(' ') : null
  // API mode: what the client actually chose, from the quote's add-ons on the server (client-selectable and included).
  const options = API_MODE
    ? (detail?.addons ?? []).filter((a) => a.is_client_selectable && a.is_included).map((a) => ({ label: a.description, price: Number(a.amount) || 0 }))
    : chosenOptions(q)
  // Client's link: the window as the server sees it (10 days after signing, once). Staff preview: worked out here.
  const window_ = extras?.cancellation
  const cancellable = window_ ? window_.can_request : canCancel(q)
  const deadline = window_ ? new Date(window_.deadline) : q.signature ? cancellationDeadline(q.signature.at) : null
  const requestedAt = window_?.requested_at ?? null

  return (
    <>
      <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
        <span className="w-16 h-16 rounded-full bg-tone-good text-white mx-auto flex items-center justify-center">
          <Check className="w-8 h-8" />
        </span>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-5">
          {t("Merci, c'est")} <em className="accent-serif">{t('accepté')}</em>!
        </h1>
        <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">{t('Soumission {no} · {work} · {total} taxes incluses.', { no: q.no, work: t(q.workType), total: money(pricing.total) })}</p>

        <dl className="mt-6 max-w-md mx-auto text-left rounded-xl border border-hairline divide-y divide-hairline text-sm">
          {[
            [t('Signé par'), sig.name],
            [t('Date'), at.date],
            [t('Heure'), at.time],
            // No IP address is recorded with the backend.
            ...(API_MODE ? [] : [[t('Adresse IP'), sig.ip || '—']]),
            [
              t('Mode de signature'),
              // API mode: the server says where it was accepted; at the office with a drawn signature = on the tablet.
              API_MODE && detail?.accepted_via
                ? detail.accepted_via === 'client_portal'
                  ? t('En ligne')
                  : q.signature
                    ? t('Tablette, en personne')
                    : t('Au bureau')
                : q.signature
                  ? sig.device === 'tablet'
                    ? t('Tablette, en personne')
                    : t('En ligne')
                  : t('Au bureau'),
            ],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 px-4 py-2.5">
              <dt className="text-ink-mute">{k}</dt>
              <dd className="font-semibold text-right tnum">{v}</dd>
            </div>
          ))}
        </dl>

        {options.length > 0 && (
          <div className="mt-4 max-w-md mx-auto text-left rounded-xl border border-hairline px-4 py-3 text-sm">
            <p className="label-caps mb-1.5">{t('Options choisies')}</p>
            <ul className="space-y-1">
              {options.map((o) => (
                <li key={o.label} className="flex justify-between gap-3">
                  <span className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-tone-good" />
                    {t(o.label)}
                  </span>
                  <span className="tnum font-semibold">{o.price ? `+ ${money(o.price)}` : t('Inclus')}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap justify-center gap-2 mt-6">
          {API_MODE ? (
            // The client PDF's own document (same template as « Créer et enregistrer »), with the signature filled in.
            <button
              disabled={pdfBusy}
              onClick={async () => {
                setPdfBusy(true)
                try {
                  await signedCopyPdf({ quoteId: q.id, no: q.no, token, signer: sig.name, signedAt: sig.at, image: signatureImage(q.id) })
                } catch (e) {
                  toast(errorMessage(e))
                } finally {
                  setPdfBusy(false)
                }
              }}
              className="btn btn-md btn-primary"
            >
              {pdfBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {t('Télécharger la copie signée (PDF)')}
            </button>
          ) : (
            <Link to={portalHref(token, q.no, '/copie-signee')} className="btn btn-md btn-primary">
              <Download className="w-4 h-4" />
              {t('Télécharger la copie signée (PDF)')}
            </Link>
          )}
          <button
            onClick={() =>
              addReminderToCalendar({
                no: q.no,
                company: companyById(q.company).name,
                details: [
                  deposit ? t('Dépôt de {amount} à payer.', { amount: money(deposit.amount) }) : '',
                  t('Nous communiquerons avec vous pour fixer la date des travaux.'),
                  rep ? t('Votre contact : {name}, {phone}', { name: rep.name, phone: rep.phone }) : '',
                ].filter(Boolean),
              })
            }
            className="btn btn-md btn-secondary"
          >
            <CalendarPlus className="w-4 h-4" />
            {t('Ajouter un rappel')}
          </button>
        </div>
        {/* With the backend no copy is e-mailed on acceptance: the claim is demo only. */}
        {mailed && (
          <p className="text-xs text-ink-mute mt-4 inline-flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5" />
            {API_MODE ? t('Un courriel de confirmation avec le lien vers votre copie signée est envoyé à {email}.', { email: client.email }) : t('Une copie signée a été envoyée automatiquement à {email}.', { email: client.email })}
          </p>
        )}
      </section>

      <section className="bg-white rounded-2xl shadow-card p-5 md:p-7">
        <h2 className="text-xl md:text-2xl font-semibold tracking-tight mb-4">{t('Prochaines étapes')}</h2>
        <ol className="space-y-4">
          {deposit ? (
            <NextStep icon={Wallet} title={t('Dépôt de {amount}', { amount: money(deposit.amount) })}>
              {payNote('{pct} % du total, payable à la signature.', { pct: deposit.pct }) ?? t('{pct} % du total, payable à la signature. Les instructions de paiement (virement Interac, chèque ou carte) sont dans le courriel de confirmation.', { pct: deposit.pct })}
            </NextStep>
          ) : (
            <NextStep icon={Wallet} title={t('Aucun dépôt à payer')}>
              {schedule.length === 1
                ? (payNote('Le total de {amount} est payable à la fin des travaux.', { amount: money(schedule[0].amount) }) ?? t('Le total de {amount} est payable à la fin des travaux. Les instructions de paiement (virement Interac, chèque ou carte) sont dans le courriel de confirmation.', { amount: money(schedule[0].amount) }))
                : (payNote('Les paiements suivent le calendrier de la soumission.') ?? t('Les paiements suivent le calendrier de la soumission. Les instructions de paiement sont dans le courriel de confirmation.'))}
            </NextStep>
          )}
          <NextStep icon={CalendarClock} title={t('Planification des travaux')}>
            {coordinator
              ? deposit
                ? t('{name} communiquera avec vous dans les 2 jours ouvrables suivant la réception du dépôt pour fixer la date des travaux.', { name: coordinator.first })
                : t('{name} communiquera avec vous dans les 2 jours ouvrables pour fixer la date des travaux.', { name: coordinator.first })
              : deposit
                ? t('Nous communiquerons avec vous après la réception du dépôt pour fixer la date des travaux.')
                : t('Nous communiquerons avec vous pour fixer la date des travaux.')}
          </NextStep>
          <NextStep icon={Hammer} title={t('Réalisation')}>
            {t('Les dates peuvent être déplacées en raison de la météo; nous vous avisons la veille. {rep} reste votre contact pour toute question.', { rep: rep?.first ?? '' })}
          </NextStep>
        </ol>
        {rep && (
          <div className="flex flex-wrap gap-2 mt-5">
            {rep.phone && (
              <a href={`tel:${rep.phone.replace(/\D/g, '')}`} className="btn btn-sm btn-secondary">
                <Phone className="w-4 h-4" />
                {t('Appeler {name}', { name: rep.first })}
              </a>
            )}
            <MessageRep rep={rep} token={token} className="btn btn-sm btn-secondary" label={t('Écrire à {name}', { name: rep.first })} />
          </div>
        )}
      </section>

      <SharedFiles files={extras?.attachments} />

      {requestedAt && (
        <section className="bg-white rounded-2xl shadow-card p-5 md:p-7">
          <h2 className="text-md font-semibold">{t('Demande d’annulation reçue')}</h2>
          <p className="text-sm text-ink-secondary mt-1">
            {t('Reçue le {date}. Le bureau communiquera avec vous pour la suite.', { date: new Date(requestedAt).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) })}
          </p>
        </section>
      )}

      {cancellable && deadline && !requestedAt && (
        <section className="bg-white rounded-2xl shadow-card p-5 md:p-7">
          <h2 className="text-md font-semibold">{t('Droit de résolution')}</h2>
          <p className="text-sm text-ink-secondary mt-1">
            {t("Vous pouvez résoudre ce contrat sans frais ni pénalité jusqu'au {date} (art. 58 de la Loi sur la protection du consommateur).", { date: deadline.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) })}
          </p>
          <Link to={portalHref(token, q.no, '/annulation')} className="btn btn-sm btn-ghost mt-3 -ml-2">
            <FileX className="w-4 h-4" />
            {t('Formulaire de résolution')}
          </Link>
        </section>
      )}
    </>
  )
}

function NextStep({ icon: Icon, title, children }: { icon: typeof Wallet; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="w-9 h-9 rounded-full bg-sand text-ink-secondary flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-sm text-ink-mute mt-0.5">{children}</p>
      </div>
    </li>
  )
}

/** Refused (just now, or opened later) or cancelled under art. 58 (mockup: `p5`). */
function ClosedPanel({ q, justRefused, phone }: { q: QuoteRecord; justRefused: boolean; phone: string }) {
  const cancelled = !!q.cancellation
  return (
    <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
      <span className="w-16 h-16 rounded-full bg-sand text-ink-mute mx-auto flex items-center justify-center">
        <X className="w-8 h-8" />
      </span>
      {justRefused ? (
        <>
          <h1 className="text-3xl font-semibold tracking-tight mt-5">
            {t('Merci pour votre')} <em className="accent-serif">{t('réponse')}</em>
          </h1>
          <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">{q.refusalReason ? t('Votre décision est notée ({reason}).', { reason: t(q.refusalReason).toLowerCase() }) : t('Votre décision est notée.')}</p>
        </>
      ) : (
        <>
          <h1 className="text-3xl font-semibold tracking-tight mt-5">{cancelled ? t('Contrat résolu') : t('Cette soumission est fermée')}</h1>
          <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">
            {cancelled
              ? t('Le contrat {no} a été résolu le {date} en vertu de l’article 58 de la Loi sur la protection du consommateur.', { no: q.no, date: new Date(q.cancellation!.at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) })
              : t('La soumission {no} a été refusée et ne peut plus être signée en ligne.', { no: q.no })}
          </p>
        </>
      )}
      <Notice tone="info" className="mt-6 max-w-md mx-auto text-left">
        {t('Vous avez changé d’idée ou souhaitez une nouvelle soumission? Appelez-nous au {phone}.', { phone })}
      </Notice>
    </section>
  )
}

/**
 * API mode: the protection plans (add-ons sharing an option_group), one block per group. Picking a plan includes it
 * and leaves out the one picked before in that group (PATCH per add-on); the totals then come from the quote the
 * server sends back. A group where the rep included several plans (one per section of the house) is shown as
 * separate switches instead, so each can be kept or left out. Locked once the quote is signed or refused.
 */
/** The client gives their CAA-Québec member number; the server applies the company's rate (and cap) to the subtotal. */
function ApiCaaBox({ detail, pct, max, big, locked, onSave, preview }: { detail: ApiQuote; pct: string | number | null; max: string | number | null; big: boolean; locked: boolean; onSave: (member: string | null) => Promise<void>; preview?: boolean }) {
  const saved = detail.caa_member_number ?? ''
  const [on, setOn] = useState(!!saved)
  const [no, setNo] = useState(saved)
  const [busy, setBusy] = useState(false)
  // QA #40: the reason a number is refused, shown under the field (the page had no toast, so nothing showed).
  const [problem, setProblem] = useState('')
  useEffect(() => {
    setOn(!!saved)
    setNo(saved)
  }, [saved])
  const discount = toNum(detail.caa_discount_amount ?? 0)
  const save = async (member: string | null) => {
    if (busy) return
    // QA #40: same rule as the server (6 to 20 digits, spaces and dashes allowed), said before sending.
    if (member !== null && !/^\d{6,20}$/.test(member.replace(/[\s-]/g, ''))) return setProblem(t('Numéro de membre CAA invalide : de 6 à 20 chiffres.'))
    setProblem('')
    setBusy(true)
    try {
      await onSave(member)
    } catch (e) {
      setProblem(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const rate = pct != null ? Number(pct).toLocaleString(locale(), { maximumFractionDigits: 2 }) : null
  const cap = max != null ? money(toNum(max), false) : null
  return (
    <div className="rounded-xl border border-hairline p-4">
      <label className={cn('flex items-start gap-3', locked ? 'cursor-default' : 'cursor-pointer')}>
        <input
          type="checkbox"
          checked={on}
          disabled={locked || busy}
          onChange={() => {
            // Unticked with a number saved: the discount is removed.
            if (on && saved) void save(null)
            if (on) setNo('')
            setOn(!on)
          }}
          className="w-5 h-5 mt-0.5 accent-[var(--color-primary)] shrink-0"
        />
        <span className="min-w-0">
          <span className={cn('flex items-center gap-1.5 font-semibold', big ? 'text-md' : 'text-sm')}>
            <BadgePercent className="w-4 h-4 text-tone-good" />
            {t('Je suis membre CAA-Québec')}
          </span>
          <span className="block text-xs text-ink-mute mt-0.5">
            {rate
              ? cap
                ? t('Rabais de {pct} % sur le prix avant taxes (maximum {cap}). Les taxes sont calculées sur le prix réduit. La carte de membre sera vérifiée le jour des travaux.', { pct: rate, cap })
                : t('Rabais de {pct} % sur le prix avant taxes. Les taxes sont calculées sur le prix réduit. La carte de membre sera vérifiée le jour des travaux.', { pct: rate })
              : t('La carte de membre sera vérifiée le jour des travaux.')}
          </span>
        </span>
        {saved && discount > 0 && <span className="ml-auto text-sm font-semibold tnum text-tone-good-ink whitespace-nowrap">− {money(discount, true)}</span>}
      </label>
      {on && !locked && (
        <form
          className="flex flex-wrap items-end gap-2 mt-3 pl-8"
          onSubmit={(e) => {
            e.preventDefault()
            if (no.trim() && no.trim() !== saved) void save(no.trim())
          }}
        >
          <label className="flex flex-col gap-1 flex-1 min-w-[10rem] max-w-xs">
            <span className="label-caps">{t('No de membre CAA')}</span>
            <input value={no} onChange={(e) => (setNo(e.target.value), setProblem(''))} maxLength={30} inputMode="numeric" className={cn('form-input', problem && 'border-tone-critical')} aria-invalid={!!problem} />
          </label>
          {no.trim() !== saved && (
            <button className="btn btn-md btn-primary" disabled={!no.trim() || busy}>
              {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
              {saved ? t('Mettre à jour') : t('Appliquer le rabais')}
            </button>
          )}
          {problem && <p role="alert" className="basis-full text-xs font-semibold text-tone-critical-ink">{problem}</p>}
          {/* QA #80: the staff preview saves nothing; say so where the button is. */}
          {preview && <p className="basis-full text-xs text-ink-mute">{t('Aperçu client : le rabais n’est pas appliqué ici. Le client l’applique depuis son lien, ou entrez le numéro dans l’onglet Prix de la soumission.')}</p>}
        </form>
      )}
      {locked && saved && <p className="text-xs text-ink-mute mt-2 pl-8 tnum">{t('No de membre : {no}', { no: saved })}</p>}
    </div>
  )
}

function ApiPlanChoices({ plans, big, locked, onSet }: { plans: ApiQuote['addons']; big: boolean; locked: boolean; onSet: (id: string, on: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const groups = [...new Set(plans.map((a) => a.option_group as string))]
  const run = async (key: string, steps: [string, boolean][]) => {
    if (locked || busy || !steps.length) return
    setBusy(key)
    try {
      for (const [id, on] of steps) await onSet(id, on)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const card = (key: string, on: boolean, title: string, detail: string | null, price: string, onClick: () => void, video?: string | null, multi?: boolean) => (
    <div key={key} className={cn('rounded-xl border transition-colors flex flex-col', on ? 'border-primary bg-primary-wash ring-1 ring-primary' : 'border-hairline-strong bg-white hover:bg-sand', locked && !on && 'opacity-60')}>
      <button role={multi ? 'switch' : 'radio'} aria-checked={on} disabled={locked || !!busy} onClick={onClick} className="text-left p-3.5 pb-2 flex-1 disabled:cursor-default">
        <span className="flex items-start justify-between gap-2">
          <span className={cn('font-semibold', big ? 'text-md' : 'text-sm')}>{title}</span>
          <span className={cn('w-5 h-5 border flex items-center justify-center shrink-0', multi ? 'rounded-md' : 'rounded-full', on ? 'bg-primary border-primary text-white' : 'border-hairline-strong')}>
            {busy === key ? <LoaderCircle className={cn('w-3 h-3 animate-spin', on ? 'text-white' : 'text-primary')} /> : on && <Check className="w-3 h-3" />}
          </span>
        </span>
        {detail && <span className="block text-xs text-ink-mute mt-1">{detail}</span>}
        <span className="block text-sm font-semibold tnum mt-2">{price}</span>
      </button>
      {video && <VideoLink url={video} title={title} className="px-3.5 pb-3" />}
    </div>
  )
  const price = (a: ApiQuote['addons'][number]) => (toNum(a.amount) ? `+ ${money(toNum(a.amount))}` : t('Inclus'))
  return (
    <div className="space-y-5">
      {groups.map((g) => {
        const list = plans.filter((a) => a.option_group === g)
        const chosen = list.filter((a) => a.is_included)
        const multi = chosen.length > 1
        return (
          <div key={g}>
            {groups.length > 1 && <p className="label-caps mb-2">{g}</p>}
            <div className="grid sm:grid-cols-2 gap-2.5" role={multi ? 'group' : 'radiogroup'} aria-label={groups.length > 1 ? g : t('Choisissez votre protection')}>
              {list.map((a) =>
                card(
                  a.id,
                  a.is_included,
                  a.description,
                  a.warranty_text,
                  price(a),
                  // Radio: this plan in first, then the others of the group out (no moment with none picked).
                  () => void run(a.id, multi ? [[a.id, !a.is_included]] : a.is_included ? [] : [[a.id, true], ...chosen.map((c) => [c.id, false] as [string, boolean])]),
                  a.video_url,
                  multi,
                ),
              )}
              {!multi && card(`none:${g}`, !chosen.length, t('Aucune protection'), null, t('Inclus'), () => void run(`none:${g}`, chosen.map((c) => [c.id, false] as [string, boolean])))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** API mode: optional work the client can add or leave out (is_client_selectable, no option group). */
function ApiOptionToggles({ options, big, locked, onSet }: { options: ApiQuote['addons']; big: boolean; locked: boolean; onSet: (id: string, on: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const toggle = async (id: string, on: boolean) => {
    if (locked || busy) return
    setBusy(id)
    try {
      await onSet(id, on)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="grid sm:grid-cols-2 gap-2.5">
      {options.map((a) => (
        <div key={a.id} className={cn('rounded-xl border transition-colors flex flex-col', a.is_included ? 'border-primary bg-primary-wash ring-1 ring-primary' : 'border-hairline-strong bg-white hover:bg-sand')}>
          <button role="switch" aria-checked={a.is_included} disabled={locked || !!busy} onClick={() => void toggle(a.id, !a.is_included)} className="text-left p-3.5 pb-2 flex-1 disabled:cursor-default">
            <span className="flex items-start justify-between gap-2">
              <span className={cn('font-semibold', big ? 'text-md' : 'text-sm')}>{a.description}</span>
              <span className={cn('w-5 h-5 rounded-md border flex items-center justify-center shrink-0', a.is_included ? 'bg-primary border-primary text-white' : 'border-hairline-strong')}>
                {busy === a.id ? <LoaderCircle className={cn('w-3 h-3 animate-spin', a.is_included ? 'text-white' : 'text-primary')} /> : a.is_included ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3 text-ink-mute" />}
              </span>
            </span>
            {a.warranty_text && <span className="block text-xs text-ink-mute mt-1">{a.warranty_text}</span>}
            <span className="block text-sm font-semibold tnum mt-2">
              + {money(toNum(a.amount))}
              {a.is_included && <span className="ml-2 text-2xs font-semibold text-tone-good-ink">{t('Ajouté')}</span>}
            </span>
          </button>
          {a.video_url && <VideoLink url={a.video_url} title={a.description} className="px-3.5 pb-3" />}
        </div>
      ))}
    </div>
  )
}

/** Files the team shared with the client (short-lived links; the page is reloaded for fresh ones). */
function SharedFiles({ files }: { files?: PortalAttachment[] }) {
  if (!files?.length) return null
  return (
    <PortalSection title={t('Documents')}>
      <ul className="divide-y divide-hairline -my-2">
        {files.map((f) => (
          <li key={f.id} className="flex items-center gap-3 py-2.5 text-sm">
            <FileText className="w-4 h-4 text-ink-mute shrink-0" />
            <span className="flex-1 min-w-0 truncate text-ink-secondary">{f.name}</span>
            {f.url ? (
              <a href={f.url} target="_blank" rel="noreferrer" className="btn btn-xs btn-secondary">
                <Download className="w-3.5 h-3.5" />
                {t('Ouvrir')}
              </a>
            ) : (
              <span className="text-2xs text-ink-mute">{t('Lien expiré : rechargez la page')}</span>
            )}
          </li>
        ))}
      </ul>
    </PortalSection>
  )
}

/**
 * « Texto » / « Écrire à … »: the client writes to the team from the page (POST /portal/<token>/message). It lands
 * unread in the client's conversation and stops the follow-ups. The staff preview has no link: nothing is sent.
 */
function MessageRep({ rep, token, className, label }: { rep: { first: string }; token?: string; className: string; label?: string }) {
  const [open, setOpen] = useState(false)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const send = async () => {
    if (!body.trim() || busy) return
    if (!token) {
      toast(t('Aperçu : le client écrit d’ici, rien n’est envoyé.'))
      return
    }
    setBusy(true)
    try {
      await publicMessage(token, body)
      setSent(true)
      setBody('')
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" onClick={() => (setOpen(true), setSent(false))} className={className}>
        <MessageSquare className="w-3.5 h-3.5" />
        {label ?? t('Texto')}
      </button>
      {open && (
        <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="message-rep-title">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <div className="relative w-full sm:max-w-md bg-white text-ink rounded-t-xl sm:rounded-xl shadow-float p-5 space-y-3 menu-in">
            <header className="flex items-start gap-3">
              <h3 id="message-rep-title" className="text-md font-semibold flex-1">
                {t('Écrire à {name}', { name: rep.first })}
              </h3>
              <button className="btn btn-sm btn-ghost px-2" onClick={() => setOpen(false)} aria-label={t('Fermer')}>
                <X className="w-4 h-4" />
              </button>
            </header>
            {sent ? (
              <p className="text-sm text-ink-secondary flex gap-2">
                <Check className="w-4 h-4 text-tone-good mt-0.5 shrink-0" />
                {t('Message envoyé. {name} vous répondra dès que possible.', { name: rep.first })}
              </p>
            ) : (
              <>
                <textarea className="form-input h-auto py-2.5" rows={4} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('Votre question ou votre message…')} autoFocus />
                <button type="button" className="btn btn-md btn-primary w-full" disabled={!body.trim() || busy} onClick={() => void send()}>
                  {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-4 h-4" />}
                  {t('Envoyer')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}

