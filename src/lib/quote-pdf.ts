/**
 * Quote PDFs are made in the browser from the page the API renders (GET /quotes/:id/documents/html):
 * - printHtml: the browser's print dialog (« Enregistrer en PDF »), best quality;
 * - htmlToPdf: a PDF file (Letter pages) to store on the quote (POST /quotes/:id/documents).
 * The HTML is self-contained (logo and photos embedded, no scripts); it is shown in a same-origin iframe (srcdoc), so
 * the app's own styles never touch it and its styles never touch the app.
 */

/** Letter page and the template's margins (@page: 14 mm top / sides, 16 mm bottom), in PDF points. */
const PAGE = { w: 612, h: 792 }
const MARGIN = { top: 39.69, side: 39.69, bottom: 45.35 }
const PT_TO_PX = 96 / 72
/** Content box of a page in CSS pixels (the width the page is laid out at, the height of one page slice). */
const CONTENT_PX = { w: Math.round((PAGE.w - 2 * MARGIN.side) * PT_TO_PX), h: Math.floor((PAGE.h - MARGIN.top - MARGIN.bottom) * PT_TO_PX) }

/** A hidden iframe holding the page, laid out at the printed width; resolves once its images are decoded. */
function mountFrame(html: string, visibleForLayout: boolean): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    Object.assign(frame.style, visibleForLayout
      ? { position: 'fixed', left: '-10000px', top: '0', width: `${CONTENT_PX.w}px`, height: `${CONTENT_PX.h}px`, border: '0' }
      : { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' })
    frame.onload = async () => {
      const doc = frame.contentDocument
      if (!doc) return reject(new Error('Aperçu impossible.'))
      // Margins are those of the PDF page, not of the screen.
      doc.body.style.margin = '0'
      await Promise.all([...doc.images].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))))
      resolve(frame)
    }
    frame.srcdoc = html
    document.body.appendChild(frame)
  })
}

/** Opens the print dialog on the page (the user picks « Enregistrer en PDF » or a printer). */
export async function printHtml(html: string) {
  const frame = await mountFrame(html, false)
  const win = frame.contentWindow!
  const cleanup = () => window.setTimeout(() => frame.remove(), 500)
  win.addEventListener('afterprint', cleanup, { once: true })
  win.focus()
  win.print()
  // Some browsers never fire afterprint for an iframe: remove it after a while anyway.
  window.setTimeout(() => frame.isConnected && frame.remove(), 120_000)
}

/** Where a page may end: before a row, heading, paragraph or block (so a table row is never cut in two). */
function breakPoints(doc: Document): number[] {
  const tops = new Set<number>()
  const bodyTop = doc.body.getBoundingClientRect().top
  for (const el of doc.body.querySelectorAll('tr, h1, h2, h3, h4, p, li, section, table, .signature, .internal, .totals, body > div, section > div')) {
    tops.add(Math.round(el.getBoundingClientRect().top - bodyTop))
  }
  return [...tops].sort((a, b) => a - b)
}

/** Renders the page to a Letter PDF file (images of each page; text is not selectable). */
export async function htmlToPdf(html: string): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  const frame = await mountFrame(html, true)
  try {
    const doc = frame.contentDocument!
    const total = Math.ceil(doc.documentElement.scrollHeight)
    frame.style.height = `${total}px`
    const scale = 2
    const canvas = await html2canvas(doc.body, { scale, backgroundColor: '#ffffff', useCORS: true, windowWidth: CONTENT_PX.w, windowHeight: total, width: CONTENT_PX.w, height: total })
    const points = breakPoints(doc)
    const pdf = new jsPDF({ unit: 'pt', format: 'letter', compress: true })
    let y = 0
    let first = true
    while (y < total - 2) {
      // The last break point that still fits on this page (but not too early, to avoid near-empty pages).
      const limit = y + CONTENT_PX.h
      let end = limit >= total ? total : points.filter((p) => p > y + CONTENT_PX.h * 0.5 && p <= limit).pop() ?? limit
      if (end <= y) end = limit
      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = Math.ceil((end - y) * scale)
      const ctx = slice.getContext('2d')!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, slice.width, slice.height)
      ctx.drawImage(canvas, 0, y * scale, canvas.width, slice.height, 0, 0, canvas.width, slice.height)
      if (!first) pdf.addPage('letter')
      first = false
      pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN.side, MARGIN.top, PAGE.w - 2 * MARGIN.side, (end - y) / PT_TO_PX, undefined, 'FAST')
      y = end
    }
    return pdf.output('blob')
  } finally {
    frame.remove()
  }
}
