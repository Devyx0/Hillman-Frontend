import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, FileX, LoaderCircle, Printer } from 'lucide-react'
import { CompanyLogo } from '../../components/ui'
import { Notice } from '../../components/states'
import { fullName, repById } from '../../data/mock'
import { CONSUMER_RESOLUTION_TEXT } from '../../data/quote-builder'
import { locale, t } from '../../i18n'
import { money } from '../../lib/utils'
import { PaymentList, PriceTable } from './blocks'
import { termsOf } from './parts'
import { API_MODE } from '../../api/config'
import { errorMessage } from '../../api/http'
import { toast } from '../../lib/toast'
import { signedCopyHtml, signedCopyPdf, type SignedCopyInput } from '../../lib/signed-copy'
import type { QuoteRecord } from '../../data/store'
import { SIGNED_STATUSES, canCancel, portalPricing, portalScope, signatureImage, signatureOf } from './pricing'
import { PortalError, PortalFrame, PortalNotFound, PortalSkeleton, clientAddress, companyInfo, formatSignedAt, portalHref, usePortalCompany, usePortalQuote } from './shell'

/**
 * Printable signed copy of the contract (`/portail/:no/copie-signee`, PDF item 6). With the backend, "Télécharger"
 * makes the PDF of « Créer et enregistrer » (same template) with the signature on its line (lib/signed-copy); demo
 * mode uses the browser's print dialog. The toolbar and portal chrome are hidden when printing.
 */
export default function SignedCopy() {
  const { no } = useParams()
  const { state, quote: q, client, retry, token, detail } = usePortalQuote(no)
  const settings = usePortalCompany(q?.company)
  if (state === 'loading') return <PortalSkeleton />
  if (state === 'error') return <PortalError onRetry={retry} />
  if (!q || !client) return <PortalNotFound no={no} />

  const signedOrClosed = SIGNED_STATUSES.includes(q.status) || !!q.cancellation
  if (!signedOrClosed)
    return (
      <PortalFrame company={q.company}>
        <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{t('Cette soumission n’est pas encore signée')}</h1>
          <p className="text-md text-ink-mute mt-2">{t('La copie signée sera disponible après la signature.')}</p>
          <Link to={portalHref(token, q.no)} className="btn btn-md btn-primary mt-6">
            {t('Voir la soumission')}
          </Link>
        </section>
      </PortalFrame>
    )

  const co = companyInfo(q.company, settings)
  const rep = repById(q.repId)
  const pricing = portalPricing(q)
  const { included, exclusions } = portalScope(q)
  // Signed when the signature was saved; without one (accepted at the office), when the quote was accepted.
  const saved = signatureOf(q, fullName(client))
  const sig = !q.signature && detail?.accepted_at ? { ...saved, at: detail.accepted_at } : saved
  const at = formatSignedAt(sig.at, locale())
  const image = signatureImage(q.id)
  const quoteDate = new Date(q.date + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })
  // With the backend the signed copy IS the client PDF's document (same template as « Créer et enregistrer »), signed.
  if (API_MODE)
    return <TemplateCopy input={{ quoteId: q.id, no: q.no, token, signer: sig.name, signedAt: sig.at, image }} backTo={portalHref(token, q.no)} cancelTo={canCancel(q) ? portalHref(token, q.no, '/annulation') : undefined} />

  return (
    <div className="min-h-dvh bg-sand font-sans text-ink print:bg-white">
      <div className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-hairline print:hidden">
        <div className="max-w-3xl mx-auto h-14 px-4 flex items-center justify-between gap-2">
          <Link to={portalHref(token, q.no)} className="btn btn-sm btn-ghost -ml-2">
            <ArrowLeft className="w-4 h-4" />
            {t('Retour')}
          </Link>
          <DownloadButton q={q} token={token} signer={sig.name} signedAt={sig.at} image={image} />
        </div>
      </div>

      <main className="max-w-3xl mx-auto px-4 py-6 md:py-10 print:p-0 print:max-w-none">
        {q.cancellation && (
          <Notice tone="critical" className="mb-4 print:mb-6">
            {t('Contrat résolu le {date} (art. 58 LPC).', { date: new Date(q.cancellation.at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) })}
          </Notice>
        )}
        <article className="bg-white rounded-2xl shadow-card p-5 sm:p-8 md:p-10 print:shadow-none print:rounded-none print:p-0 space-y-7 text-sm">
          <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-hairline">
            <div>
              <CompanyLogo id={q.company} className="h-10 max-w-[200px]" />
              <p className="text-xs text-ink-mute mt-3 leading-relaxed">
                {co.address}
                <br />
                {co.phone} · {co.email}
                <br />
                {t('Licence RBQ {rbq}', { rbq: co.rbq })}
              </p>
            </div>
            <div className="sm:text-right">
              <p className="eyebrow text-ink-mute">{t('Contrat signé')}</p>
              <p className="text-2xl font-semibold tracking-tight mt-1">{t('Soumission {no}', { no: q.no })}</p>
              <p className="text-xs text-ink-mute mt-1">{t('Datée du {date}', { date: quoteDate })}</p>
            </div>
          </header>

          <section className="grid sm:grid-cols-2 gap-5">
            <div>
              <p className="label-caps mb-1">{t('Client')}</p>
              <p className="font-semibold">{fullName(client)}</p>
              <p className="text-ink-secondary">{clientAddress(q)}</p>
              <p className="text-ink-secondary">
                {client.phone} · {client.email}
              </p>
            </div>
            <div>
              <p className="label-caps mb-1">{t('Travaux')}</p>
              <p className="font-semibold">{t(q.workType)}</p>
              {rep && <p className="text-ink-secondary">{t('Estimateur : {name}', { name: rep.name })}</p>}
            </div>
          </section>

          <section>
            <h2 className="text-md font-semibold mb-2">{t('Prix')}</h2>
            <PriceTable pricing={pricing} />
          </section>

          <section className="break-inside-avoid">
            <h2 className="text-md font-semibold mb-2">{t('Travaux inclus')}</h2>
            <div className="space-y-3">
              {included.map((s) => (
                <div key={s.name} className="break-inside-avoid">
                  <p className="font-semibold">{t(s.name)}</p>
                  <ul className="mt-1 space-y-0.5 text-ink-secondary">
                    {s.lines.map((l) => (
                      <li key={l}>· {l}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {exclusions.length > 0 && (
              <p className="mt-3 text-xs text-ink-mute">
                <span className="font-semibold text-ink-secondary">{t('Exclus :')}</span> {exclusions.join(' · ')}
              </p>
            )}
          </section>

          <section className="break-inside-avoid">
            <h2 className="text-md font-semibold mb-2">{t('Calendrier des paiements')}</h2>
            <PaymentList q={q} total={pricing.total} />
          </section>

          <section className="break-inside-avoid">
            <h2 className="text-md font-semibold mb-2">{t('Termes et conditions')}</h2>
            <div className="space-y-2">
              {termsOf(settings?.terms_and_conditions).map((s, i) => (
                <p key={i} className="text-xs text-ink-secondary leading-relaxed whitespace-pre-line">
                  {s.t && <span className="font-semibold text-ink">{t(s.t)}. </span>}
                  {t(s.d)}
                </p>
              ))}
            </div>
          </section>

          <section className="break-inside-avoid rounded-xl border-2 border-ink/80 p-4 sm:p-5">
            <p className="label-caps">{t('Signature du client')}</p>
            <div className="h-24 mt-2 border-b border-hairline-strong flex items-end">
              {image ? <img src={image} alt={t('Signature de {name}', { name: sig.name })} className="max-h-24 max-w-full object-contain object-left" /> : <span className="font-serif italic text-2xl text-ink pb-1">{sig.name}</span>}
            </div>
            <p className="text-xs text-ink-secondary mt-3 leading-relaxed">
              {/* No IP address is recorded with the backend. */}
              {sig.ip && !API_MODE
                ? t('Signé électroniquement par {name} le {date} à {time} · IP {ip}', { name: sig.name, date: at.date, time: at.time, ip: sig.ip })
                : t('Signé par {name} le {date}', { name: sig.name, date: at.date })}
              {q.signature?.device === 'tablet' && <> · {t('signé en personne sur tablette')}</>}
            </p>
            <p className="text-xs text-ink-mute mt-1">{t('Total accepté : {total} taxes incluses', { total: money(pricing.total) })}</p>
          </section>

          <section className="break-inside-avoid border-t border-hairline pt-5">
            <h2 className="text-sm font-semibold">{t('Droit de résolution du consommateur')}</h2>
            <p className="text-xs text-ink-secondary mt-1 leading-relaxed">{t(CONSUMER_RESOLUTION_TEXT)}</p>
            {canCancel(q) && (
              <Link to={portalHref(token, q.no, '/annulation')} className="btn btn-sm btn-ghost mt-2 -ml-2 print:hidden">
                <FileX className="w-4 h-4" />
                {t('Formulaire de résolution')}
              </Link>
            )}
          </section>

          <footer className="text-2xs text-ink-mute text-center pt-2">
            {co.name} · NEQ {co.neq} · {co.site}
          </footer>
        </article>
      </main>
    </div>
  )
}

/** « Télécharger » the signed copy: the saved client PDF's document with the signature (demo: the print dialog). */
function DownloadButton({ q, token, signer, signedAt, image }: { q: QuoteRecord; token?: string; signer: string; signedAt: string; image?: string }) {
  const [busy, setBusy] = useState(false)
  const download = async () => {
    if (!API_MODE) return window.print()
    if (busy) return
    setBusy(true)
    try {
      await signedCopyPdf({ quoteId: q.id, no: q.no, token, signer, signedAt, image })
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button onClick={() => void download()} disabled={busy} className="btn btn-sm btn-primary">
      {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
      {t('Télécharger / imprimer (PDF)')}
    </button>
  )
}

/**
 * The signed copy as the client PDF's own document (lib/signed-copy): shown as it prints, and downloaded as the same
 * PDF. The consumer's cancellation form stays one click away while the 10 days run.
 */
function TemplateCopy({ input, backTo, cancelTo }: { input: SignedCopyInput; backTo: string; cancelTo?: string }) {
  const [html, setHtml] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [height, setHeight] = useState(1100)
  // The image's link is re-signed on every refresh of the quote: only a different image (its path) loads the copy again.
  const key = `${input.quoteId}|${input.token ?? ''}|${input.signer}|${input.signedAt}|${input.image?.startsWith('data:') ? input.image.length : (input.image ?? '').split('?')[0]}`
  useEffect(() => {
    let alive = true
    setHtml(undefined)
    setFailed(false)
    signedCopyHtml(input).then(
      (h) => alive && setHtml(h),
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const download = async () => {
    if (!html || busy) return
    setBusy(true)
    try {
      await signedCopyPdf(input, html)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="min-h-dvh bg-sand font-sans text-ink">
      <div className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-hairline">
        <div className="max-w-4xl mx-auto h-14 px-4 flex items-center justify-between gap-2">
          <Link to={backTo} className="btn btn-sm btn-ghost -ml-2">
            <ArrowLeft className="w-4 h-4" />
            {t('Retour')}
          </Link>
          <div className="flex items-center gap-2">
            {cancelTo && (
              <Link to={cancelTo} className="btn btn-sm btn-ghost">
                <FileX className="w-4 h-4" />
                <span className="hidden sm:inline">{t('Formulaire de résolution')}</span>
              </Link>
            )}
            <button onClick={() => void download()} disabled={!html || busy} className="btn btn-sm btn-primary">
              {busy || (!html && !failed) ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              {t('Télécharger (PDF)')}
            </button>
          </div>
        </div>
      </div>
      <main className="max-w-4xl mx-auto px-2 sm:px-4 py-4 md:py-8">
        {failed ? (
          <Notice tone="warn">{t('La copie signée ne peut pas être affichée pour le moment. Réessayez dans quelques minutes.')}</Notice>
        ) : !html ? (
          <div className="rounded-xl bg-white shadow-card h-[70vh] flex items-center justify-center text-ink-mute">
            <LoaderCircle className="w-6 h-6 animate-spin" />
          </div>
        ) : (
          <div className="rounded-xl bg-white shadow-card overflow-x-auto">
            <iframe
              title={t('Copie signée')}
              srcDoc={html}
              sandbox="allow-same-origin"
              className="block w-full min-w-[640px] border-0"
              style={{ height }}
              onLoad={(e) => setHeight(e.currentTarget.contentDocument?.documentElement.scrollHeight ?? 1100)}
            />
          </div>
        )}
      </main>
    </div>
  )
}
