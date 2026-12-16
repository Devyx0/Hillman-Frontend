/**
 * The signed copy PDF: the same document as « Créer et enregistrer » (the server's client quote, as stored with the PDF
 * that was saved or sent), with the client's signature written on the template's « Signature du client » line. The
 * template itself is not changed; only that blank line is filled in before the PDF is made.
 */
import * as api from '../api/endpoints'
import { sendableDocument } from '../data/quote-send'
import { htmlToPdf } from './quote-pdf'
import { locale, t } from '../i18n'

const SIGNATURE_LINE = '<div>Signature du client<br><br>Date :</div>'

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** A data: URL of the image (the PDF renderer cannot read a cross-site link reliably). */
async function asDataUrl(src: string): Promise<string | undefined> {
  if (src.startsWith('data:')) return src
  try {
    const blob = await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject()))
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => resolve(undefined)
      reader.readAsDataURL(blob)
    })
  } catch {
    return undefined
  }
}

/** The document's HTML: the stored copy of the last client PDF, else (staff, none stored) the server's current render. */
async function documentHtml(quoteId: string, token?: string): Promise<string> {
  if (token) {
    const { url } = await api.portalDocumentHtml(token)
    return api.withDocumentStyles(await fetch(url).then((r) => r.text()))
  }
  const stored = (await api.listDocuments(quoteId)).filter(sendableDocument)[0]
  if (stored) {
    try {
      const { url } = await api.downloadDocument(stored.id, 'html')
      return api.withDocumentStyles(await fetch(url).then((r) => (r.ok ? r.text() : Promise.reject())))
    } catch {
      /* stored before the server kept its HTML: rendered again below, same template and options */
    }
  }
  return api.documentHtml(quoteId, { kind: 'client_quote', include_work_prices: false, include_costs: false })
}

/**
 * The saved signature's image, read again from the server when the copy is made: its URL is a short-lived signed
 * link, so the one kept from an earlier load may have expired. A signature just drawn on this device (data: URL) is
 * used as is. Client's link: GET /portal/:token/quote (no open counted); staff: GET /quotes/:id.
 */
async function freshSignature(o: SignedCopyInput): Promise<string | undefined> {
  if (o.image?.startsWith('data:')) return o.image
  try {
    const url = o.token ? (await api.portalQuote(o.token)).signature?.url : (await api.getQuote(o.quoteId)).signature?.url
    return url ?? o.image
  } catch {
    return o.image
  }
}

export interface SignedCopyInput { quoteId: string; no: string; token?: string; signer: string; signedAt: string; image?: string }

/** The signed copy's HTML: the saved client PDF's document with the client's signature line filled in. */
export async function signedCopyHtml(o: SignedCopyInput) {
  const [html, image] = await Promise.all([
    documentHtml(o.quoteId, o.token),
    freshSignature(o).then((src) => (src ? asDataUrl(src) : undefined)),
  ])
  const date = new Date(o.signedAt).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })
  // Same lines as the template (« Signature du client », the signature, « Date : »), filled in: the drawn signature
  // and the signer's name, then the date the quote was signed on its own « Date : » line.
  const filled =
    '<div style="height:auto">Signature du client' +
    (image ? `<br><img src="${image}" alt="" style="display:block;height:44px;max-width:100%;object-fit:contain;object-position:left;margin:2px 0">` : '<br>') +
    `${escape(o.signer)}<br>Date : ${escape(date)}</div>`
  return html.includes(SIGNATURE_LINE) ? html.replace(SIGNATURE_LINE, filled) : html
}

/** The signed copy as a PDF file, named after the quote (made like « Créer et enregistrer »: htmlToPdf). */
export async function signedCopyPdf(o: SignedCopyInput, html?: string) {
  const pdf = await htmlToPdf(html ?? (await signedCopyHtml(o)))
  const url = URL.createObjectURL(pdf)
  const a = document.createElement('a')
  a.href = url
  a.download = `${t('Soumission')} ${o.no} – ${t('Copie signée')}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
