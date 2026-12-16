import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { FileQuestion, Phone } from 'lucide-react'
import { CompanyLogo } from '../../components/ui'
import { ErrorState } from '../../components/states'
import { COMPANIES, clientById, clientLang, companyById, fullName, type CompanyId } from '../../data/mock'
import { quoteByNo, request, useStore, type QuoteRecord } from '../../data/store'
import { COMPANY_PROFILES } from '../catalogue/data'
import { t, type Lang } from '../../i18n'
import { LanguageSwitch, useLanguage } from '../../i18n/LanguageProvider'
import { cn } from '../../lib/utils'
import { API_MODE } from '../../api/config'
import { getSession } from '../../api/auth'
import * as api from '../../api/endpoints'
import { companyUuid, refreshQuote } from '../../data/api-sync'
import type { ApiCompanySettings, ApiQuote } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { PUBLIC_SETTINGS, loadPublicQuote, type PortalExtras } from '../../data/portal-public'

/** The code of the link the client received (#/portail/c/<token>); undefined on the staff preview (/portail/<no>). */
export const usePortalToken = () => useParams().token

/** Path of a portal page for this quote: by link code when the page was opened from the client's link. */
export const portalHref = (token: string | undefined, no: string, suffix = '') =>
  token ? `/portail/c/${token}${suffix}` : `/portail/${no}${suffix}`

type LoadState = 'loading' | 'error' | 'ready'

/**
 * Loads the quote behind a portal link. The fetch goes through `request()` (fake latency) so the
 * skeleton and error states behave like they will with the API; `?demo=erreur` forces the error.
 * Once loaded, the quote is read live from the store so status changes show immediately.
 */
export function usePortalQuote(routeNo?: string) {
  useStore()
  const token = usePortalToken()
  // Opened from the client's link: the quote number is known once the quote is loaded by its link code.
  const [tokenNo, setTokenNo] = useState<string>()
  const no = token ? tokenNo : routeNo
  usePortalLanguage(no)
  const [params] = useSearchParams()
  const fail = params.get('demo') === 'erreur'
  const [state, setState] = useState<LoadState>('loading')
  const [attempt, setAttempt] = useState(0)
  // API mode: the full quote as the server returns it (warranties, add-ons…), once fetched.
  const [detail, setDetail] = useState<ApiQuote>()
  const [extras, setExtras] = useState<PortalExtras>()
  const { status } = useAuth()

  // Client's link: GET /portal/<token>/quote, no sign-in.
  useEffect(() => {
    if (!token) return
    let alive = true
    setState('loading')
    // A new link starts empty: an unknown one shows « not found », never the quote of the link opened before.
    setTokenNo(undefined)
    setDetail(undefined)
    setExtras(undefined)
    loadPublicQuote(token).then(
      (r) => {
        if (!alive) return
        setTokenNo(r.no)
        setDetail(r.detail)
        setExtras(r.extras)
        setState('ready')
      },
      (e: { status?: number }) => {
        if (!alive) return
        // An unknown link shows « not found » (no quote); anything else can be retried.
        setState(e?.status === 404 ? 'ready' : 'error')
      },
    )
    return () => {
      alive = false
    }
  }, [token, attempt])

  useEffect(() => {
    if (API_MODE || token) return
    let alive = true
    setState('loading')
    request(() => quoteByNo(no), { ms: 500, fail: fail && attempt === 0 })
      .then(() => alive && setState('ready'))
      .catch(() => alive && setState('error'))
    return () => {
      alive = false
    }
  }, [no, fail, attempt])

  // API mode (staff preview): wait until the signed-in user's data is on screen, then make sure this quote is
  // there and current. A quote not in the loaded lists yet (first load still streaming, or an older one) is
  // fetched directly, so the preview never flashes « code introuvable » before showing the quote.
  useEffect(() => {
    if (!API_MODE || token) return
    if (status === 'loading') {
      setState('loading')
      return
    }
    let alive = true
    setState('loading')
    ;(async () => {
      if (!no || !getSession()) return
      const known = quoteByNo(no)
      if (known) {
        // Known already, but the page shows what the server has (prices, plans, scope): wait for its copy, so the
        // local draft never flashes first. Offline or failing: the copy kept on this device.
        const r = await refreshQuote(known.id).catch(() => undefined)
        if (alive && r) setDetail(r.quote)
        if (alive && r) void staffExtras(r.quote.id).then((x) => alive && setExtras(x))
        return
      }
      const digits = no.replace(/\D/g, '')
      let hit = (await api.listQuotes({ search: no, limit: 20 })).items.find((x) => x.display_number === no)
      if (!hit && digits && digits !== no) hit = (await api.listQuotes({ search: digits, limit: 20 })).items.find((x) => x.display_number === no)
      if (hit) {
        const r = await refreshQuote(hit.id)
        if (alive) setDetail(r.quote)
        if (alive) void staffExtras(r.quote.id).then((x) => alive && setExtras(x))
      }
    })().then(
      () => alive && setState('ready'),
      () => alive && setState('error'),
    )
    return () => {
      alive = false
    }
  }, [no, status, attempt, token])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  const quote = state === 'ready' ? quoteByNo(no) : undefined
  const client = quote ? clientById(quote.clientId) : undefined
  /** API mode: re-reads the quote from the server (after the client picks a protection plan). */
  const reload = useCallback(async () => {
    if (token) {
      const r = await loadPublicQuote(token)
      setDetail(r.detail)
      setExtras(r.extras)
      return
    }
    if (!quote) return
    const r = await refreshQuote(quote.id)
    setDetail(r.quote)
  }, [quote, token])
  /** After an action through the link: the page data the server sent back. */
  const applyPublic = useCallback((r: { detail: ApiQuote; extras: PortalExtras }) => {
    setDetail(r.detail)
    setExtras(r.extras)
  }, [])
  const current = quote && detail?.id === quote.id
  return { state, quote, client, retry, reload, setDetail, applyPublic, token, detail: current ? detail : undefined, extras: current ? extras : undefined }
}

/** Staff preview: the files shared with the client (no link, so no cancellation window from the server). */
async function staffExtras(quoteId: string): Promise<PortalExtras> {
  const files = await api.listAttachments(quoteId).catch(() => [])
  return { attachments: files.filter((f) => f.share_with_client).map(({ id, name, mime_type, size_bytes, url }) => ({ id, name, mime_type, size_bytes, url })), cancellation: null }
}

// ── Company settings (API mode) ──────────────────────────────────────────────
const SETTINGS = new Map<string, Promise<ApiCompanySettings | null>>()

/** API mode: GET /companies/:id/settings of the quote's company (address, e-mail, site, NEQ, terms), once per session. */
export function usePortalCompany(company?: CompanyId): ApiCompanySettings | null {
  const id = API_MODE ? companyUuid(company) : undefined
  const [loaded, setLoaded] = useState<{ id: string; s: ApiCompanySettings | null }>()
  useEffect(() => {
    if (!id) return
    let alive = true
    // Client's link: the company came with the quote (no sign-in for GET /companies/:id/settings).
    const pub = PUBLIC_SETTINGS.get(id)
    if (pub) {
      setLoaded({ id, s: pub })
      return
    }
    let p = SETTINGS.get(id)
    if (!p) {
      p = api.getCompanySettings(id).catch(() => {
        SETTINGS.delete(id)
        return null
      })
      SETTINGS.set(id, p)
    }
    p.then((s) => alive && setLoaded({ id, s }))
    return () => {
      alive = false
    }
  }, [id])
  return id && loaded?.id === id ? loaded.s : null
}

// ── Portal language ──────────────────────────────────────────────────────────
const STORAGE_KEY = 'hillman.lang'
/** Quote links already opened in this session (their language was set once; the switch then rules). */
const languageSet = new Set<string>()
/** The staff UI language before the first portal link of the session switched it (see restoreStaffLanguage). */
let staffLang: Lang | null = null

/**
 * The portal opens in the CLIENT's language (`clientLang(client)`), whatever the language of the
 * device; the EN / FR switch in the header still works afterwards. The language the rep saved for the
 * office app is kept in storage, so previewing a client's portal doesn't change the rep's own setting.
 */
function usePortalLanguage(no?: string) {
  const { lang, setLang } = useLanguage()
  const q = quoteByNo(no)
  const want = q ? clientLang(clientById(q.clientId)) : undefined
  useLayoutEffect(() => {
    if (!no || !want || languageSet.has(no)) return
    languageSet.add(no)
    if (want === lang) return
    let saved: string | null = null
    try {
      saved = localStorage.getItem(STORAGE_KEY)
    } catch {
      /* storage unavailable */
    }
    staffLang ??= lang
    setLang(want)
    try {
      if (saved) localStorage.setItem(STORAGE_KEY, saved)
    } catch {
      /* storage unavailable */
    }
  }, [no, want, lang, setLang])
}

/** Back to the office app from the portal (tablet hand-back): restore the rep's own language. */
export function useRestoreStaffLanguage() {
  const { lang, setLang } = useLanguage()
  return () => {
    if (staffLang && staffLang !== lang) setLang(staffLang)
    staffLang = null
  }
}

/**
 * Company identity for the portal (logo, phone, RBQ, address). With the backend, the company's settings
 * (`usePortalCompany`) win; the built-in profile fills only what they leave empty.
 */
export function companyInfo(id: CompanyId, s?: ApiCompanySettings | null) {
  const c = companyById(id)
  const p = COMPANY_PROFILES[id]
  const street = s ? [s.civic_number, s.street].filter(Boolean).join(', ') : ''
  const province = s?.province_code === 'QC' ? 'Québec' : s?.province_code
  const address = s && street && s.city ? `${street}, ${s.city} (${province})${s.postal_code ? ' ' + s.postal_code : ''}` : p.address
  return {
    ...c,
    name: s?.name || c.name,
    phone: s?.phone || c.phone,
    rbq: s?.rbq_number || c.rbq,
    address,
    // The e-mail printed on quotes (Paramètres › Compagnies) first; else the reply-to / sending address.
    email: s?.display_email || s?.reply_to_email || s?.email_from || p.mail,
    site: s?.website || p.site,
    neq: s?.neq || p.neq,
  }
}

export const clientName = (q: QuoteRecord) => {
  const c = clientById(q.clientId)
  return c ? fullName(c) : ''
}

export const clientAddress = (q: QuoteRecord) => {
  const c = clientById(q.clientId)
  if (!c) return ''
  // Parts left out when empty (a client without an address gives '').
  const street = [c.no, c.street].filter((x) => x?.trim()).join(' ')
  const city = c.city?.trim() ? `${c.city.trim()} (Québec)` : ''
  return [street, [city, c.postal?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/** Portal top bar. `bare` keeps only the logo and the language switch (tablet signing). */
export function PortalHeader({ company, bare, right }: { company?: CompanyId; bare?: boolean; right?: ReactNode }) {
  const c = company ? companyById(company) : COMPANIES[0]
  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-hairline print:hidden">
      <div className="max-w-5xl mx-auto h-16 px-4 md:px-6 flex items-center justify-between gap-3">
        {company ? <CompanyLogo id={company} className="h-9 sm:h-10 max-w-[150px] sm:max-w-[190px]" /> : <span className="text-md font-semibold">Hillman</span>}
        <div className="flex items-center gap-2">
          {!bare && right}
          <LanguageSwitch />
          {!bare && company && (
            <a href={`tel:${c.phone}`} className="btn btn-sm btn-secondary">
              <Phone className="w-4 h-4" />
              <span className="hidden sm:inline">{c.phone}</span>
            </a>
          )}
        </div>
      </div>
    </header>
  )
}

export function PortalFooter({ company }: { company: CompanyId }) {
  const c = companyInfo(company, usePortalCompany(company))
  return (
    <footer className="pt-6 text-center text-2xs text-ink-mute print:hidden">
      {c.name} · {c.phone} · RBQ {c.rbq}
    </footer>
  )
}

/** Page frame shared by the portal screens. */
export function PortalFrame({ company, bare, children, className }: { company?: CompanyId; bare?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className="min-h-dvh bg-sand font-sans text-ink print:bg-white">
      <PortalHeader company={company} bare={bare} />
      <main className={cn('max-w-5xl mx-auto px-4 md:px-6 py-6 md:py-10 space-y-5', className)}>{children}</main>
    </div>
  )
}

/** Skeleton while the quote loads. */
export function PortalSkeleton() {
  return (
    <PortalFrame>
      <div aria-busy="true" role="status" aria-label={t('Chargement…')} className="space-y-5">
        <div className="rounded-2xl bg-ink/90 p-5 md:p-8 space-y-3">
          <span className="block h-3 w-28 rounded bg-white/20 animate-pulse" />
          <span className="block h-8 w-3/4 rounded bg-white/20 animate-pulse" />
          <span className="block h-4 w-1/2 rounded bg-white/15 animate-pulse" />
        </div>
        <div className="grid lg:grid-cols-[1fr_320px] gap-5">
          <div className="space-y-5">
            {[0, 1].map((i) => (
              <div key={i} className="bg-white rounded-2xl shadow-card p-5 md:p-7 space-y-3">
                <span className="block h-5 w-32 rounded bg-sand animate-pulse" />
                {[0, 1, 2].map((j) => (
                  <span key={j} className="block h-4 w-full rounded bg-sand animate-pulse" />
                ))}
              </div>
            ))}
          </div>
          <div className="hidden lg:block bg-white rounded-2xl shadow-card p-5 h-48 space-y-3">
            <span className="block h-3 w-16 rounded bg-sand animate-pulse" />
            <span className="block h-8 w-40 rounded bg-sand animate-pulse" />
            <span className="block h-11 w-full rounded-lg bg-sand animate-pulse mt-6" />
          </div>
        </div>
      </div>
    </PortalFrame>
  )
}

export function PortalError({ onRetry }: { onRetry: () => void }) {
  return (
    <PortalFrame>
      <section className="rounded-2xl bg-white shadow-card">
        <ErrorState title={t('Impossible de charger votre soumission')} onRetry={onRetry} />
      </section>
    </PortalFrame>
  )
}

/** Unknown or expired link. */
export function PortalNotFound({ no }: { no?: string }) {
  return (
    <PortalFrame>
      <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
        <span className="w-16 h-16 rounded-full bg-sand text-ink-mute mx-auto flex items-center justify-center">
          <FileQuestion className="w-8 h-8" />
        </span>
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight mt-5">{t('Soumission introuvable')}</h1>
        <p className="text-md text-ink-mute mt-2 max-w-md mx-auto">
          {t("Le lien que vous avez utilisé ne correspond à aucune soumission{no}. Il est peut-être incomplet ou la soumission a été remplacée par une nouvelle version.", { no: no ? ` (${no})` : '' })}
        </p>
        <p className="text-sm text-ink-mute mt-4">{t('Communiquez avec nous et nous vous enverrons un nouveau lien :')}</p>
        <div className="flex flex-wrap justify-center gap-2 mt-3">
          {COMPANIES.map((c) => (
            <a key={c.id} href={`tel:${c.phone}`} className="btn btn-sm btn-secondary">
              <Phone className="w-4 h-4" />
              {c.short} · {c.phone}
            </a>
          ))}
        </div>
      </section>
    </PortalFrame>
  )
}

/** Date and time of a signature, in the current language. */
export function formatSignedAt(iso: string, locale: string) {
  const d = new Date(iso)
  return {
    date: d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }),
    time: d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
  }
}
