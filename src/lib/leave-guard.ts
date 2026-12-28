/**
 * Warn before leaving a page with unsaved changes (QA #30). Each form with changes not yet saved calls
 * `useLeaveGuard(true)`; while at least one does:
 * - closing or reloading the tab asks the browser's own « Leave site? »;
 * - a click on an in-app link (sidebar, breadcrumbs…) asks first, and goes on only if the user agrees;
 * - the browser's Back / Forward buttons are undone, then ask the same question.
 */
import { useEffect } from 'react'
import { confirmAction } from '../components/states'
import { t } from '../i18n'

let dirtyForms = 0
let asking = false

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirtyForms) return
  e.preventDefault()
  e.returnValue = ''
}

function onClick(e: MouseEvent) {
  if (!dirtyForms || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return
  const href = a.getAttribute('href') ?? ''
  // In-app routes only (HashRouter): « #/… ». Phone, mail and outside links leave the page as they are.
  if (!href.startsWith('#/') || href === location.hash) return
  e.preventDefault()
  e.stopPropagation()
  if (asking) return
  asking = true
  void ask().then((ok) => {
    asking = false
    if (!ok) return
    dirtyForms = 0
    // Click the link again (nothing dirty now), so the router itself navigates and keeps its history position.
    if (a.isConnected) a.click()
    else location.hash = href.slice(1)
  })
}

const ask = () =>
  confirmAction({
    title: t('Quitter sans enregistrer ?'),
    body: t('Vos modifications non enregistrées seront perdues.'),
    confirmLabel: t('Quitter sans enregistrer'),
    danger: true,
  })

// ── Back / Forward ─────────────────────────────────────────────────────────────────────────────────────────
// The router keeps its position in history.state.idx. Pushes and replaces are followed so the position before a
// Back / Forward is known; a move while a form is dirty is hidden from the router, undone, and redone on « yes ».
const idxOf = (s: unknown): number | null => (s && typeof (s as { idx?: unknown }).idx === 'number' ? (s as { idx: number }).idx : null)
let lastIdx = idxOf(history.state)
let restoring = false

function onPopState(e: PopStateEvent) {
  if (restoring) {
    restoring = false
    e.stopImmediatePropagation()
    return
  }
  const idx = idxOf(e.state)
  if (!dirtyForms || idx === null || lastIdx === null || idx === lastIdx || asking) {
    if (!asking) lastIdx = idx
    else e.stopImmediatePropagation()
    return
  }
  e.stopImmediatePropagation()
  const delta = lastIdx - idx
  restoring = true
  history.go(delta)
  asking = true
  void ask().then((ok) => {
    asking = false
    if (!ok) return
    dirtyForms = 0
    history.go(-delta)
  })
}

type Hooks = { onPop?: (e: PopStateEvent) => void; setIdx?: (i: number | null) => void; patched?: boolean }
function installHistory() {
  // Once per page, even when the dev server reloads this module: the previous copy's listener is replaced.
  const w = window as unknown as { __leaveGuard?: Hooks }
  const h = (w.__leaveGuard ??= {})
  if (h.onPop) window.removeEventListener('popstate', h.onPop, true)
  h.onPop = onPopState
  h.setIdx = (i) => (lastIdx = i)
  if (!h.patched) {
    h.patched = true
    for (const k of ['pushState', 'replaceState'] as const) {
      const orig = history[k].bind(history)
      history[k] = (...args: Parameters<History['pushState']>) => {
        orig(...args)
        h.setIdx?.(idxOf(history.state))
      }
    }
  }
  // Installed when this module loads (imported from main.tsx), so it runs before the router's own listener.
  window.addEventListener('popstate', onPopState, true)
}
installHistory()

let installed = false
function install() {
  if (installed) return
  installed = true
  window.addEventListener('beforeunload', onBeforeUnload)
  // Capture phase: runs before the router's own link handler, which then sees the event as handled.
  document.addEventListener('click', onClick, true)
}

export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    install()
    dirtyForms++
    return () => {
      dirtyForms = Math.max(0, dirtyForms - 1)
    }
  }, [dirty])
}
