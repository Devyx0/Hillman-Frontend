/**
 * Print preview: a document page (self-contained HTML, e.g. a quote from the API) shown as a Letter sheet in the
 * middle of the screen, over a dimmed backdrop. Scrolls, zooms (buttons, ⌘/Ctrl + / − / 0, ⌘/Ctrl + wheel or trackpad
 * pinch) and opens at "fit to width". Esc closes.
 *
 * The page is shown in a sandboxed frame: no scripts can run in it (sandbox without allow-scripts); allow-same-origin
 * only lets this component measure its height.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Download, LoaderCircle, Maximize2, Minus, Plus, Printer, X } from 'lucide-react'
import { cn } from '../lib/utils'
import { t } from '../i18n'

/** Letter page in CSS pixels (8.5 in × 96) and the template's @page margins (14 mm sides / top, 16 mm bottom). */
const SHEET_W = 816
const MARGIN = { x: 53, top: 53, bottom: 60 }
const CONTENT_W = SHEET_W - 2 * MARGIN.x
// Down to 25 %: "fit to width" on a phone needs about 40 %.
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
const MIN_ZOOM = ZOOM_STEPS[0]
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]
/** Space around the sheet inside the scroll area (px, each side). */
const GUTTER = 24

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))

export function PrintPreview({
  open,
  html,
  title,
  subtitle,
  onClose,
  onPrint,
  onDownload,
}: {
  open: boolean
  /** The page; null while it loads (a spinner shows). */
  html: string | null
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  onPrint?: () => void | Promise<void>
  onDownload?: () => void | Promise<void>
}) {
  if (!open) return null
  return <Preview html={html} title={title} subtitle={subtitle} onClose={onClose} onPrint={onPrint} onDownload={onDownload} />
}

function Preview({ html, title, subtitle, onClose, onPrint, onDownload }: Omit<Parameters<typeof PrintPreview>[0], 'open'>) {
  const scroller = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const [contentH, setContentH] = useState(0)
  const [zoom, setZoom] = useState(1)
  /** Follows the window size until the user picks a zoom. */
  const [fit, setFit] = useState(true)
  const [busy, setBusy] = useState<'print' | 'download' | null>(null)

  const fitZoom = useCallback(() => {
    const el = scroller.current
    return el ? clamp(Math.min(1, (el.clientWidth - 2 * GUTTER) / SHEET_W)) : 1
  }, [])

  // The current zoom for event handlers (keyboard, wheel), without re-subscribing on every change.
  const zoomRef = useRef(zoom)
  useLayoutEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  /** Zoom around a point of the scroll area (the centre, or the pointer), keeping that spot of the page in place. */
  const zoomTo = useCallback((next: number, at?: { x: number; y: number }) => {
    const el = scroller.current
    const prev = zoomRef.current
    const z = clamp(next)
    setFit(false)
    if (z === prev) return
    zoomRef.current = z
    setZoom(z)
    if (el) {
      const px = at?.x ?? el.clientWidth / 2
      const py = at?.y ?? el.clientHeight / 2
      const left = (el.scrollLeft + px) * (z / prev) - px
      const top = (el.scrollTop + py) * (z / prev) - py
      requestAnimationFrame(() => el.scrollTo({ left, top }))
    }
  }, [])
  const step = useCallback(
    (dir: 1 | -1) => {
      const z = zoomRef.current
      const next = dir > 0 ? ZOOM_STEPS.find((s) => s > z + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001)
      zoomTo(next ?? z)
    },
    [zoomTo],
  )
  const fitWidth = () => {
    setFit(true)
    setZoom(fitZoom())
  }

  // Fit to the window on open and while "fit" is on.
  useLayoutEffect(() => {
    if (!fit) return
    const apply = () => setZoom(fitZoom())
    apply()
    window.addEventListener('resize', apply)
    return () => window.removeEventListener('resize', apply)
  }, [fit, fitZoom])

  // The page's height, once loaded and whenever it changes (images decoding, fonts).
  useEffect(() => {
    const f = frame.current
    if (!f || html === null) return
    setContentH(0)
    let ro: ResizeObserver | undefined
    const measure = () => {
      const doc = f.contentDocument
      if (doc?.documentElement) setContentH(Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0)))
    }
    const onLoad = () => {
      const doc = f.contentDocument
      if (!doc) return
      doc.body.style.margin = '0'
      measure()
      ro = new ResizeObserver(measure)
      ro.observe(doc.body)
      for (const img of Array.from(doc.images)) if (!img.complete) img.addEventListener('load', measure, { once: true })
    }
    f.addEventListener('load', onLoad)
    // Already loaded (a fast srcdoc) before this effect ran.
    if (f.contentDocument?.readyState === 'complete' && f.contentDocument.body?.childElementCount) onLoad()
    return () => {
      f.removeEventListener('load', onLoad)
      ro?.disconnect()
    }
  }, [html])

  // Keyboard: Esc closes; ⌘/Ctrl + = / − / 0 zoom (instead of zooming the whole app).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        step(1)
      } else if (e.key === '-') {
        e.preventDefault()
        step(-1)
      } else if (e.key === '0') {
        e.preventDefault()
        zoomTo(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, step, zoomTo])

  // ⌘/Ctrl + wheel and trackpad pinch (a wheel event with ctrlKey) zoom around the pointer.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomTo(zoomRef.current * Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomTo])

  // Modal: the page behind does not scroll; focus moves in, and back where it was on close.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    const prevFocus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'
    closeBtn.current?.focus()
    return () => {
      document.body.style.overflow = prevOverflow
      prevFocus?.focus?.()
    }
  }, [])

  const run = async (kind: 'print' | 'download', fn?: () => void | Promise<void>) => {
    if (!fn || busy) return
    setBusy(kind)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  const sheetH = contentH + MARGIN.top + MARGIN.bottom
  const ready = html !== null && contentH > 0
  const pct = `${Math.round(zoom * 100)} %`

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-ink/75 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : t('Aperçu')}>
      {/* Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-5 py-2.5 bg-ink/60 text-white border-b border-white/10">
        <div className="min-w-0 flex-1 basis-40">
          <p className="font-semibold truncate">{title}</p>
          {subtitle && <p className="text-xs text-white/60 truncate">{subtitle}</p>}
        </div>

        <div className="order-3 sm:order-none w-full sm:w-auto flex items-center justify-center">
          <div className="inline-flex items-center rounded-lg bg-white/10 p-0.5" role="group" aria-label={t('Zoom')}>
            <ToolButton label={t('Zoom arrière')} onClick={() => step(-1)} disabled={zoom <= MIN_ZOOM}>
              <Minus className="w-4 h-4" />
            </ToolButton>
            <button className="min-w-[4.25rem] px-2 h-8 rounded-md text-sm font-semibold tnum hover:bg-white/10" onClick={() => zoomTo(1)} title={t('Taille réelle (⌘0)')}>
              {pct}
            </button>
            <ToolButton label={t('Zoom avant')} onClick={() => step(1)} disabled={zoom >= MAX_ZOOM}>
              <Plus className="w-4 h-4" />
            </ToolButton>
            <span className="w-px h-5 bg-white/15 mx-0.5" />
            <button className={cn('inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md text-sm hover:bg-white/10', fit && 'bg-white/15')} onClick={fitWidth} aria-pressed={fit}>
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t('Ajuster')}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onDownload && (
            <button className="btn btn-sm bg-white/10 text-white hover:bg-white/20 border-0" onClick={() => void run('download', onDownload)} disabled={!!busy}>
              {busy === 'download' ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              <span className="hidden sm:inline">{t('Télécharger le PDF')}</span>
            </button>
          )}
          {onPrint && (
            <button className="btn btn-sm btn-primary" onClick={() => void run('print', onPrint)} disabled={!!busy || !ready}>
              {busy === 'print' ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              <span className="hidden sm:inline">{t('Imprimer')}</span>
            </button>
          )}
          <button ref={closeBtn} className="ml-1 p-2 rounded-lg hover:bg-white/10" onClick={onClose} aria-label={t('Fermer')} title={t('Fermer (Échap)')}>
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Page — a click on the backdrop around it closes. */}
      <div
        ref={scroller}
        className="relative flex-1 overflow-auto overscroll-contain"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        <div className="mx-auto" style={{ width: SHEET_W * zoom + 2 * GUTTER, padding: GUTTER }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <div className="relative rounded-sm shadow-[0_10px_40px_rgba(0,0,0,0.45)] bg-white overflow-hidden" style={{ width: SHEET_W * zoom, height: (ready ? sheetH : 1056) * zoom }}>
            <div className="origin-top-left absolute left-0 top-0" style={{ width: SHEET_W, transform: `scale(${zoom})`, padding: `${MARGIN.top}px ${MARGIN.x}px ${MARGIN.bottom}px` }}>
              {html !== null && (
                <iframe
                  ref={frame}
                  title={typeof title === 'string' ? title : t('Aperçu')}
                  sandbox="allow-same-origin"
                  srcDoc={html}
                  scrolling="no"
                  className={cn('block border-0 bg-white transition-opacity duration-200', ready ? 'opacity-100' : 'opacity-0')}
                  style={{ width: CONTENT_W, height: contentH || 900 }}
                />
              )}
            </div>
            {!ready && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-ink-mute">
                <LoaderCircle className="w-6 h-6 animate-spin" />
                <span className="text-sm">{t('Chargement de l’aperçu…')}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hint, desktop only */}
      <p className="hidden md:block pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-ink/70 px-3 py-1 text-2xs text-white/70">
        {t('⌘/Ctrl + molette ou pincer pour zoomer · Échap pour fermer')}
      </p>
    </div>,
    document.body,
  )
}

function ToolButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button className="w-8 h-8 inline-flex items-center justify-center rounded-md hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent" onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      {children}
    </button>
  )
}
