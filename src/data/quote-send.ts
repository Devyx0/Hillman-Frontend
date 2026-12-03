/**
 * Sending a quote to its client (POST /quotes/:id/send), shared by the quote's « Envoyer » tab and the « Envoyer un
 * courriel » drawer (client file, quotes list, pipeline, agenda…). The API sends the company's « Envoi de soumission »
 * template with the link to the quote and a stored client PDF; when the quote has none yet, it is made here first.
 */
import * as api from '../api/endpoints'
import type { ApiDocument, MessageChannel, SendQuoteResult, Uuid } from '../api/types'
import { htmlToPdf } from '../lib/quote-pdf'

/** A client PDF without costs: the only kind the API sends. */
export const sendableDocument = (d: ApiDocument) => d.kind === 'client_quote' && !d.include_costs

/** Makes the client PDF (no work prices, no costs) from the page the API renders, and stores it on the quote. */
export async function createClientPdf(quoteId: Uuid): Promise<ApiDocument> {
  const o: api.DocumentOptions = { kind: 'client_quote', include_work_prices: false, include_costs: false }
  const pdf = await htmlToPdf(await api.documentHtml(quoteId, o))
  const r = await api.uploadDocument(quoteId, o, pdf)
  window.dispatchEvent(new CustomEvent('quote-documents-changed', { detail: quoteId }))
  return r.document
}

/**
 * Sends the quote on the given channels. `documentId`: the PDF to send; default the latest stored client PDF, made
 * first when there is none. `onStep` reports « pdf » while the PDF is being made, then « send ».
 */
export async function sendQuoteTo(quoteId: Uuid, channels: MessageChannel[], opts: { documentId?: Uuid; onStep?: (step: 'pdf' | 'send') => void } = {}): Promise<SendQuoteResult> {
  let documentId = opts.documentId
  if (!documentId) {
    documentId = (await api.listDocuments(quoteId)).filter(sendableDocument)[0]?.id
    if (!documentId) {
      opts.onStep?.('pdf')
      documentId = (await createClientPdf(quoteId)).id
    }
  }
  opts.onStep?.('send')
  const r = await api.sendQuote(quoteId, { channels, document_id: documentId })
  window.dispatchEvent(new CustomEvent('quote-sent', { detail: quoteId }))
  return r
}
