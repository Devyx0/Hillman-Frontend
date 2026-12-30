/**
 * Quote editor with the backend (route `soumissions/:id` in API mode). The quote is loaded with GET /quotes/:id
 * and every section saves through its endpoint; totals, taxes and margins always come from the server.
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { GutterObligations } from '../../../api/types'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Archive, CircleDollarSign, Copy, Download, Ellipsis, Eye, FileQuestion, GitBranch, LoaderCircle, Lock, MapPin, Send, Trash2 } from 'lucide-react'
import * as api from '../../../api/endpoints'
import { errorMessage } from '../../../api/http'
import { OPEN_API_STATUSES, toNum } from '../../../api/mappers'
import { refusalLabel } from '../../../data/refusal-reasons'
import { useAuth } from '../../../auth/AuthContext'
import { useAccess } from '../../../auth/access'
import { StatusPicker } from '../../../components/quote-shared'
import { ErrorState, Loading, NoAccess, confirmAction } from '../../../components/states'
import { CompanyBadge, Empty, OldBadge, Page, RecordLink, RepAvatar, type Icon } from '../../../components/ui'
import { deleteQuotes, duplicateQuote } from '../../../data/actions'
import { clientById, companyById, fullName, repById } from '../../../data/mock'
import { roleIn } from '../../../data/api-sync'
import { useApp } from '../../../context/AppContext'
import { quoteById, useStore } from '../../../data/store'
import { locale, t } from '../../../i18n'
import { toast } from '../../../lib/toast'
import { cn, money } from '../../../lib/utils'
import { htmlToPdf } from '../../../lib/quote-pdf'
import { ApiDocumentsSection, ApiHistorySection, ApiPhotosSection } from './media'
import { ApiFollowUpsCard, ApiSendSection } from './sending'
import { ApiCoutantsSection, ApiExpertisesSection, ApiGarantiesSection, ApiInfosSection, ApiNotesSection, ApiObligationsSection, ApiPrixSection, ApiTierOptions, ApiTravauxSection } from './sections'
import { useApiQuote, type ApiQuoteState } from './useApiQuote'
import { ApiNotes } from '../../../components/ApiNotes'
import { BuilderSection } from '../../../components/quote-shared'
import { useQuoteBuilder, type Builder } from '../useQuoteBuilder'
import { ActionsMenu, ComposeDrawer } from '../../../components/messaging'
import { ApiActualProfit, ApiAttachments, ApiCaaOption, ApiPaymentDialog, ApiPaymentSchedule, ApiWorkOrderNote } from './money'
import { ApiQuantitesSection } from './quantites'
import { gutterFormFromServer } from './gutter-sync'
import { EnvoiSection } from '../EnvoiSection'
import { SuiviSection } from '../SuiviSection'

type S = ApiQuoteState & { quote: NonNullable<ApiQuoteState['quote']> }

const longDate = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00Z' : iso).toLocaleDateString(locale(), { timeZone: 'America/Toronto', day: 'numeric', month: 'long', year: 'numeric' })

export default function ApiQuoteBuilder({ id }: { id: string }) {
  useStore()
  const state = useApiQuote(id)
  const access = useAccess()
  // QA #81: a quote opened by link while another company is selected switches the header (logo, menu) to the
  // quote's company; the Groupe Hillman view is kept as it is.
  const { scope, setScope } = useApp()
  const { user } = useAuth()
  const quoteCompany = state.company
  useEffect(() => {
    // Same membership test as setScope, so the toast never announces a switch that didn't happen.
    if (!quoteCompany || scope === 'all' || scope === quoteCompany || !roleIn(quoteCompany) || (user && !user.companies.includes(quoteCompany))) return
    setScope(quoteCompany)
    toast(t('Compte : {name}', { name: companyById(quoteCompany)?.name ?? '' }))
  }, [quoteCompany]) // eslint-disable-line react-hooks/exhaustive-deps

  if (state.load === 'loading')
    return (
      <Page>
        <div className="flex justify-center py-16 text-ink-mute">
          <LoaderCircle className="w-5 h-5 animate-spin" />
        </div>
      </Page>
    )
  if (state.load === 'missing' || (state.load === 'ready' && !state.quote))
    return (
      <Page>
        <div className="card p-6">
          <Empty icon={FileQuestion} title={t('Soumission introuvable')}>
            <Link to="/soumissions" className="btn btn-sm btn-secondary mt-3">
              {t('Retour aux soumissions')}
            </Link>
          </Empty>
        </div>
      </Page>
    )
  if (state.load === 'error' || !state.quote)
    return (
      <Page>
        <div className="card">
          <ErrorState onRetry={state.retry}>{state.error}</ErrorState>
        </div>
      </Page>
    )
  const record = quoteById(state.quote.id)
  if (record && !access.quote(record))
    return (
      <Page>
        <div className="card">
          <NoAccess>{t('Cette soumission appartient à un autre représentant ou à une compagnie à laquelle vous n’avez pas accès.')}</NoAccess>
        </div>
      </Page>
    )
  // Just deleted (QA #41): the cached row is gone before the page leaves; the editor needs it.
  if (!record) return <Loading className="min-h-[50vh]" />
  return <Editor s={state as S} />
}

type TabId = 'details' | 'travaux' | 'prix' | 'fichiers' | 'envoi' | 'suivi' | 'journal'

/** The quote is long: one tab per stage of the work. The tab is kept in the URL (`?onglet=`). */
const TABS: { id: TabId; label: string; hint: string }[] = [
  { id: 'details', label: 'Détails', hint: 'Client, chantier, obligations' },
  { id: 'travaux', label: 'Travaux', hint: 'Clauses, expertises, garanties' },
  { id: 'prix', label: 'Prix', hint: 'Coûtants, prix, ajouts' },
  { id: 'fichiers', label: 'Notes et fichiers', hint: 'Notes, photos, pièces jointes' },
  { id: 'envoi', label: 'Envoi', hint: 'PDF et envoi au client' },
  { id: 'suivi', label: 'Suivi', hint: 'Décision et relances' },
  { id: 'journal', label: 'Journal des modifications', hint: 'Qui a changé quoi, et quand' },
]

function Editor({ s }: { s: S }) {
  const { quote, isAdmin, readOnly } = s
  // The original editor's state, for the parts that have no API yet (follow-up decision panel). CAA, payment schedule,
  // real profit, work-order note, attachments and payments are saved on the server (./money). Signature Gouttières: the
  // gutter form is in Obligations (PUT /obligations), the quantities are the quote's cost lines, and the protection
  // plans are the catalogue's grouped add-ons (option_group) added to the quote. This draft only computes the form's
  // quantities and never writes the quote's amounts or status (see syncQuoteAmounts, EnvoiSection, recordPayment).
  const b = useQuoteBuilder(quoteById(quote.id)!)
  // Signature Gouttières: the quantities follow the gutter form saved on the server.
  const gutterObligations = quote.work_type?.obligation_form === 'gutter' ? (quote.obligations as GutterObligations | null) : null
  useEffect(() => {
    if (gutterObligations) b.setGutter(gutterFormFromServer(gutterObligations, b.gutter))
  }, [gutterObligations]) // eslint-disable-line react-hooks/exhaustive-deps
  const [paying, setPaying] = useState(false)
  const company = b.quote.company
  const [params, setParams] = useSearchParams()
  // The change log is for admins (as before, when it sat under « Suivi »).
  const tabs = TABS.filter((x) => x.id !== 'journal' || isAdmin)
  const TAB_IDS = tabs.map((x) => x.id)
  const fromUrl = params.get('onglet') as TabId | null
  const tab: TabId = fromUrl && TAB_IDS.includes(fromUrl) ? fromUrl : 'details'
  // A tab is mounted the first time it is opened, then kept: switching tabs never loses unsaved edits.
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set([tab]))
  if (!visited.has(tab)) setVisited(new Set([...visited, tab]))
  const setTab = (next: TabId) => {
    setParams(
      (p) => {
        p.set('onglet', next)
        return p
      },
      { replace: true },
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const hasOptions = quote.addons.some((a) => a.option_group)
  const counts: Partial<Record<TabId, number>> = { travaux: quote.scope_items.length, fichiers: quote.photos.length }
  // Old imported quote: every field, button and menu of the panel is disabled (view only); `open` content stays usable.
  const panel = (id: TabId, children: ReactNode, open?: ReactNode) =>
    visited.has(id) ? (
      <div role="tabpanel" id={`tab-${id}`} aria-labelledby={`tabbtn-${id}`} hidden={tab !== id} className="space-y-6">
        {open}
        <fieldset disabled={readOnly} className="min-w-0 space-y-6">
          {children}
        </fieldset>
      </div>
    ) : null
  // Signed quote (QA #1): what the client signed (price, CAA, payment terms, clauses, cost lines, add-ons, obligations,
  // printed notes) is locked by the server; status, assignment, internal notes, photos, payments stay editable.
  const signed = isSignedQuote(quote)
  const locked = (children: ReactNode) => (
    <fieldset disabled={signed} className="min-w-0 space-y-6">
      {children}
    </fieldset>
  )

  return (
    <Page wide className="pb-28 xl:pb-10">
      <Header s={s} b={b} onTab={setTab} />
      <div className="sticky top-16 z-20 -mx-4 md:-mx-8 px-4 md:px-8 bg-sand/95 backdrop-blur border-b border-hairline">
        <div className="flex items-center gap-3">
          <nav className="flex-1 min-w-0 flex gap-1 overflow-x-auto nav-scroll -mb-px" role="tablist" aria-label={t('Onglets de la soumission')}>
            {tabs.map((x) => {
              const active = tab === x.id
              return (
                <button
                  key={x.id}
                  id={`tabbtn-${x.id}`}
                  role="tab"
                  aria-selected={active}
                  aria-controls={`tab-${x.id}`}
                  onClick={() => setTab(x.id)}
                  title={t(x.hint)}
                  className={cn(
                    'shrink-0 h-11 px-3 md:px-4 inline-flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors',
                    active ? 'border-primary text-ink' : 'border-transparent text-ink-mute hover:text-ink hover:border-hairline-strong',
                  )}
                >
                  {t(x.label)}
                  {!!counts[x.id] && <span className={cn('min-w-5 h-5 px-1.5 rounded-full text-2xs tnum inline-flex items-center justify-center', active ? 'bg-primary text-white' : 'bg-white text-ink-mute')}>{counts[x.id]}</span>}
                </button>
              )
            })}
          </nav>
          {s.pending > 0 && (
            <span className="shrink-0 inline-flex items-center gap-1.5 text-xs text-ink-mute" role="status">
              <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              <span className="hidden sm:inline">{t('Enregistrement…')}</span>
            </span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
        <div className="min-w-0">
          {panel(
            'details',
            <>
              <ApiInfosSection s={s} />
              {locked(
                <>
                  <ApiObligationsSection s={s} />
                  {/* Signature Gouttières: the gutter form is Obligations above; « Quantités » is the quote's cost lines, with the
                      quantities computed from the form next to them. */}
                  {company === 'sg' && quote.work_type?.obligation_form === 'gutter' && <ApiQuantitesSection s={s} b={b} />}
                </>,
              )}
            </>,
            signed ? <SignedLockNote /> : undefined,
          )}
          {panel(
            'travaux',
            locked(
              <>
                <ApiTravauxSection s={s} />
                <ApiExpertisesSection s={s} />
                <ApiGarantiesSection s={s} />
              </>,
            ),
            signed ? <SignedLockNote /> : undefined,
          )}
          {panel(
            'prix',
            <>
              {locked(
              <ApiPrixSection
                s={s}
                // Signature Gouttières: no Add-ons list; its offers are the protection plans below.
                addons={company !== 'sg'}
                extra={
                  <>
                    {/* QA #87: CAA and the plans stacked until the screen is wide; side by side next to the menus, plan
                        names wrapped a word or two per line. */}
                    <div className="mt-6 grid 2xl:grid-cols-2 gap-4 empty:hidden [&>*]:min-w-0">
                      <ApiCaaOption s={s} always={company === 'sg'} />
                      {(company === 'sg' || hasOptions) && <ApiTierOptions s={s} always={company === 'sg'} />}
                    </div>
                    <ApiPaymentSchedule s={s} />
                  </>
                }
              />
              )}
              {locked(<ApiCoutantsSection s={s} />)}
              {/* Actual profit stays editable after signing; QA #65: shown once the quote is signed (nothing is « signed » before). */}
              {isAdmin && signed && (
                <div className="bg-white rounded-xl shadow-card px-4 md:px-6 pb-4 md:pb-6 pt-px">
                  <ApiActualProfit s={s} />
                </div>
              )}
            </>,
            signed ? <SignedLockNote /> : undefined,
          )}
          {panel(
            'fichiers',
            <>
              {locked(<ApiNotesSection s={s} />)}
              <div className="bg-white rounded-xl shadow-card p-4 md:p-6">
                <ApiWorkOrderNote s={s} />
              </div>
              <BuilderSection id="internes" title={t('Notes internes')}>
                <p className="text-xs text-ink-mute -mt-2 mb-3">{t('Visibles par l’équipe seulement, jamais imprimées.')}</p>
                <ApiNotes subject="quote" id={quote.id} company={s.company} className="p-0 shadow-none" />
              </BuilderSection>
              <ApiPhotosSection s={s} />
              <ApiAttachments s={s} />
            </>,
          )}
          {readOnly
            ? panel('envoi', null, <ApiDocumentsSection s={s} />)
            : panel(
                'envoi',
                <>
                  <ApiDocumentsSection s={s} />
                  <ApiSendSection s={s} />
                  <EnvoiSection b={b} api={{ sentAt: quote.first_sent_at, views: quote.view_count, lastViewed: quote.last_viewed_at, acceptedAt: quote.accepted_at, acceptedVia: quote.accepted_via, noPrice: toNum(quote.totals.total) <= 0 }} />
                </>,
              )}
          {panel('suivi', <SuiviSection b={b} payments={false} version={quote.updated_at} followUps={<ApiFollowUpsCard s={s} />} onStatusChange={() => void s.run(() => api.getQuote(quote.id))} />)}
          {isAdmin && panel('journal', <ApiHistorySection s={s} />)}
        </div>
        <Summary s={s} onRecordPayment={() => setPaying(true)} />
      </div>
      {paying && <ApiPaymentDialog s={s} onClose={() => setPaying(false)} />}
      {/* Message drafts opened from the original sections (Envoi, Suivi). */}
      <ComposeDrawer kind={b.composeKind} ctx={b.msgCtx} onClose={() => b.setComposeKind(null)} />
      {/* Phones and tablets: the total stays in view, and the next tab is one tap away. */}
      <div className="xl:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-hairline px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center gap-3 text-sm">
        <div className="min-w-0 flex-1">
          <p className="text-2xs text-ink-mute leading-tight">{t('Total taxes incluses')}</p>
          <p className="font-semibold tnum text-ink">{money(toNum(quote.totals.total))}</p>
        </div>
        {/* QA #31: payments are recorded on a signed quote only (the server refuses the others). */}
        {!readOnly && canPay(quote) && (
          <button className="btn btn-sm btn-secondary" onClick={() => setPaying(true)} aria-label={t('Enregistrer un paiement')} title={t('Enregistrer un paiement')}>
            <CircleDollarSign className="w-4 h-4" />
          </button>
        )}
        {TAB_IDS.indexOf(tab) < TAB_IDS.length - 1 && (
          <button className="btn btn-sm btn-secondary" onClick={() => setTab(TAB_IDS[TAB_IDS.indexOf(tab) + 1])}>
            {t(tabs[TAB_IDS.indexOf(tab) + 1].label)}
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </Page>
  )
}

function Header({ s, b, onTab }: { s: S; b: Builder; onTab: (tab: TabId) => void }) {
  const { quote, run, company, readOnly } = s
  const navigate = useNavigate()
  const { can } = useAuth()
  const [menu, setMenu] = useState(false)
  const [versionLabel, setVersionLabel] = useState<string | null>(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  /** « Télécharger le PDF »: the client quote (no work prices, no costs) made into a PDF here and downloaded. */
  const downloadPdf = async () => {
    if (pdfBusy) return
    setPdfBusy(true)
    try {
      const html = await api.documentHtml(quote.id, { kind: 'client_quote', include_work_prices: false, include_costs: false })
      const pdf = await htmlToPdf(html)
      const url = URL.createObjectURL(pdf)
      const a = document.createElement('a')
      a.href = url
      a.download = `${t('Soumission')} ${quote.display_number}.pdf`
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
  const client = clientById(quote.client_id)
  const record = quoteById(quote.id)
  const rep = repById(quote.assigned_user_id ?? '')
  const site = [[quote.site_civic_number, quote.site_street].filter(Boolean).join(', '), quote.site_city].filter(Boolean).join(', ')

  const copy = async (asVersion: boolean, label?: string) => {
    try {
      const next = await duplicateQuote(quote.id, { asVersion, label })
      toast(asVersion ? t('Nouvelle version créée : {no}', { no: next.no }) : t('Soumission dupliquée : {no}', { no: next.no }))
      navigate(`/soumissions/${next.id}`)
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const remove = async () => {
    if (!(await confirmAction({ title: t('Supprimer cette soumission?'), body: t('Cette action est définitive. Les relances prévues seront annulées.'), confirmLabel: t('Supprimer'), danger: true }))) return
    try {
      await deleteQuotes([quote.id])
      toast(t('Soumission supprimée'))
      navigate('/soumissions')
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const more: { icon: Icon; label: string; run: () => void; danger?: boolean }[] = [
    { icon: Copy, label: t('Dupliquer'), run: () => void copy(false) },
    { icon: GitBranch, label: t('Nouvelle version'), run: () => setVersionLabel('') },
    // A signed quote can't be deleted (QA #2: the server refuses it).
    ...(can('delete') && s.isAdmin && !isSignedQuote(quote) ? [{ icon: Trash2, label: t('Supprimer'), run: () => void remove(), danger: true }] : []),
  ]

  return (
    <div className="space-y-4">
      {/* A link, so unsaved changes are asked about first (QA #30 leave guard). */}
      <Link to="/soumissions" className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-mute hover:text-ink">
        <ArrowLeft className="w-3.5 h-3.5" />
        {t('Soumissions')}
      </Link>
      <div className="bg-white rounded-xl shadow-card p-4 md:p-5 flex flex-col lg:flex-row lg:items-center gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <p className="eyebrow text-ink-mute tnum flex flex-wrap items-center gap-2">
            {quote.display_number}
            {quote.variant_label && ` · ${t('Version {label}', { label: quote.variant_label })}`}
            {company && <CompanyBadge id={company} />}
            {readOnly && <OldBadge />}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl sm:text-2xl md:text-3xl font-semibold tracking-tight text-ink break-words min-w-0">
              {client ? (
                <RecordLink to={`/clients/${client.id}`} title={t('Ouvrir la fiche client')} className="whitespace-normal">
                  {client.company ?? fullName(client)}
                </RecordLink>
              ) : (
                '—'
              )}
            </h1>
          </div>
          <p className="text-sm md:text-md text-ink-secondary -mt-1">
            {[quote.work_type ? t(quote.work_type.name) : '', quote.work_summary].filter(Boolean).join(' · ')}
            <span className="whitespace-nowrap">
              {' · '}
              <span className="tnum font-semibold text-ink">{money(toNum(quote.totals.subtotal), false)}</span>
              <span className="text-ink-mute text-sm tnum"> · {t('{total} taxes incluses', { total: money(toNum(quote.totals.total)) })}</span>
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm text-ink-mute">
            {site && (
              <span className="flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5" />
                {site}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <RepAvatar id={quote.assigned_user_id ?? ''} size="xs" />
              {rep?.name ?? t('Non assigné')}
            </span>
            <span>{longDate(quote.quote_date + 'T12:00')}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {record && <StatusPicker q={record} via="soumission" align="right" readOnly={readOnly} onChange={() => void run(() => api.getQuote(quote.id))} />}
          {readOnly ? (
            <button className="btn btn-sm btn-primary ml-auto lg:ml-0" onClick={() => void downloadPdf()} disabled={pdfBusy} aria-busy={pdfBusy}>
              {pdfBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {pdfBusy ? t('Création du PDF…') : t('Télécharger le PDF')}
            </button>
          ) : (
          <div className="flex flex-wrap items-center justify-end gap-2 ml-auto lg:ml-0">
            {/* « Envoyer » opens the Envoi tab (POST /quotes/:id/send); the preview and the Actions menu have no API yet. */}
            <a href={`#/portail/${quote.display_number}`} target="_blank" rel="noreferrer" className="btn btn-sm btn-secondary" title={t('Aperçu client')} aria-label={t('Aperçu client')}>
              <Eye className="w-4 h-4" />
              <span className="hidden xl:inline">{t('Aperçu client')}</span>
            </a>
            <button className="btn btn-sm btn-primary" onClick={() => onTab('envoi')}>
              <Send className="w-4 h-4" />
              {t('Envoyer')}
            </button>
            <ActionsMenu ctx={b.msgCtx} />
          <div className="relative">
            <button className="btn btn-sm btn-ghost px-2.5" aria-label={t("Plus d'actions")} onClick={() => setMenu((o) => !o)}>
              <Ellipsis className="w-4 h-4" />
            </button>
            {menu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} />
                <div className="absolute right-0 top-full mt-1.5 z-50 w-60 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in">
                  {more.map((m) => (
                    <button
                      key={m.label}
                      onClick={() => {
                        setMenu(false)
                        m.run()
                      }}
                      className={cn('w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-sand', m.danger ? 'text-tone-critical-ink' : 'text-ink-secondary')}
                    >
                      <m.icon className="w-4 h-4" />
                      {m.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          </div>
          )}
        </div>
      </div>
      {readOnly && (
        <div className="flex items-start gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-sm text-ink-secondary" role="note">
          <Archive className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
          <p>{t('Ancienne soumission importée de l’ancien système. Elle peut être consultée et téléchargée en PDF, mais pas modifiée.')}</p>
        </div>
      )}
      {versionLabel !== null && (
        <form
          className="bg-white rounded-xl shadow-card p-4 flex flex-col sm:flex-row sm:items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            const label = versionLabel.trim()
            setVersionLabel(null)
            void copy(true, label || undefined)
          }}
        >
          <label className="flex-1 flex flex-col gap-1">
            <span className="label-caps">{t('Nouvelle version · libellé (facultatif)')}</span>
            <input className="form-input" maxLength={40} value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder={t('ex. B, Option métal…')} autoFocus />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setVersionLabel(null)}>
              {t('Annuler')}
            </button>
            <button type="submit" className="btn btn-sm btn-primary">
              <GitBranch className="w-4 h-4" />
              {t('Créer la version')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function Summary({ s, onRecordPayment }: { s: S; onRecordPayment: () => void }) {
  const { quote, costView, readOnly } = s
  const open = OPEN_API_STATUSES.includes(quote.status)
  const rows: [string, string][] = [
    [t('Sous-total'), money(toNum(quote.totals.subtotal))],
    [t('TPS'), money(toNum(quote.totals.gst))],
    [t('TVQ'), money(toNum(quote.totals.qst))],
  ]
  return (
    <aside className="hidden xl:block sticky top-32 space-y-4">
      <div className="bg-white rounded-xl shadow-card p-5 space-y-2 tnum">
        {rows.map(([l, v]) => (
          <p key={l} className="flex justify-between text-sm text-ink-secondary">
            <span>{l}</span>
            <span>{v}</span>
          </p>
        ))}
        <p className="flex justify-between text-lg font-semibold text-ink border-t border-hairline pt-2">
          <span>{t('Total')}</span>
          <span>{money(toNum(quote.totals.total))}</span>
        </p>
        {costView && quote.costs && (
          <div className="border-t border-hairline pt-2 space-y-1 text-sm">
            <p className="flex justify-between text-ink-mute">
              <span>{t('Coût estimé')}</span>
              <span>{money(toNum(quote.costs.estimated_cost_amount))}</span>
            </p>
            <p className="flex justify-between font-semibold text-ink">
              <span>{t('Marge')}</span>
              <span>
                {money(toNum(quote.costs.margin_amount))}
                {quote.costs.margin_pct !== null && ` · ${toNum(quote.costs.margin_pct).toLocaleString(locale(), { maximumFractionDigits: 1 })} %`}
              </span>
            </p>
          </div>
        )}
      </div>
      {/* QA #31 / #66: disabled with a hint until the quote is signed (the server refuses payments before). */}
      {!readOnly && (
        <div>
          <button className="btn btn-md btn-primary w-full" onClick={onRecordPayment} disabled={!canPay(quote)}>
            <CircleDollarSign className="w-4 h-4" />
            {t('Enregistrer un paiement')}
          </button>
          {!canPay(quote) && <p className="text-2xs text-ink-mute mt-1.5 text-center">{t('Les paiements s’enregistrent une fois la soumission signée.')}</p>}
        </div>
      )}
      <div className="bg-white rounded-xl shadow-card p-5 space-y-2 text-sm">
        <p className="label-caps">{t('Suivi')}</p>
        {quote.first_sent_at && <p className="text-ink-secondary">{t('Envoyée le {date}', { date: longDate(quote.first_sent_at) })}</p>}
        <p className="text-ink-secondary">{quote.view_count ? t('Ouverte {n}× · dernière fois le {date}', { n: quote.view_count, date: quote.last_viewed_at ? longDate(quote.last_viewed_at) : '—' }) : t('Pas encore ouverte par le client')}</p>
        {quote.accepted_at && (
          <p className="text-tone-good-ink font-semibold">
            {quote.accepted_via === 'office' ? t('Acceptée au bureau le {date}', { date: longDate(quote.accepted_at) }) : t('Signée en ligne le {date}', { date: longDate(quote.accepted_at) })}
          </p>
        )}
        {quote.refused_at && (
          <p className="text-tone-critical-ink">
            <span className="font-semibold">{t('Refusée le {date}', { date: longDate(quote.refused_at) })}</span>
            {quote.refusal_reason && ` · ${t(refusalLabel(quote.company_id, quote.refusal_reason_key ?? quote.refusal_reason, quote.refusal_reason) ?? '')}`}
            {quote.refusal_comment && <span className="block text-ink-mute">« {quote.refusal_comment} »</span>}
          </p>
        )}
        {quote.follow_ups_stopped_at && <p className="text-ink-mute">{t('Relances arrêtées le {date}', { date: longDate(quote.follow_ups_stopped_at) })}</p>}
        {!open && !quote.accepted_at && !quote.refused_at && <p className="text-ink-mute">{t('Soumission fermée')}</p>}
      </div>
    </aside>
  )
}


/** Accepted, or a signed / completed / paid status (imported history): the server locks its content (QA #1). */
/** Payments need the client's acceptance on record (the server checks accepted_at, not the status: an imported « signed » quote without it is refused). */
const canPay = (q: { accepted_at: string | null }) => !!q.accepted_at

const isSignedQuote = (q: { accepted_at: string | null; status: string }) =>
  !!q.accepted_at || ['signed', 'completed', 'paid'].includes(q.status)

function SignedLockNote() {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-sm text-ink-secondary" role="note">
      <Lock className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
      <p>{t('Soumission signée : son contenu et son prix sont verrouillés. Pour les modifier, créez une nouvelle version (menu ⋯ › Nouvelle version).')}</p>
    </div>
  )
}
