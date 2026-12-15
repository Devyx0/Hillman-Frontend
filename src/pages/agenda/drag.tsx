/**
 * Drag and drop to reschedule a visit on the calendar.
 * - Week / day views: drag a card up or down (15-minute steps) or into another day; in the day view, into another
 *   rep's column when the user may plan for other reps. The card keeps its length.
 * - Month view: drag a card to another day; it keeps its time.
 * Mouse and pen start dragging after a few pixels. Touch (tablets, from 768px) needs a short press first, so a swipe
 * still scrolls; phones don't drag. Absences, busy blocks and work days are not dragged here.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import { DAY_END, DAY_START, type CalEvent } from './calendar'

export type DragTarget = { id: string; day: number; start: number; end: number; repId: string }
export type MoveTo = { day: number; start: number; repId: string }

interface DragApi {
  drag: DragTarget | null
  canDrag: (a: CalEvent) => boolean
  begin: (e: ReactPointerEvent<HTMLElement>, a: CalEvent, mode: 'grid' | 'month') => void
}
const DragCtx = createContext<DragApi | null>(null)
export const useCalendarDrag = () => useContext(DragCtx)

const SNAP = 0.25
const MOUSE_SLOP = 5
const TOUCH_SLOP = 8
const LONG_PRESS_MS = 350

/** Clicks that end a drag must not open the card or the day: swallow the next click (or none, if none comes). */
function swallowNextClick() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  window.addEventListener('click', stop, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
}

export function CalendarDragProvider({ children, canDrag, canReassign, onMove }: { children: ReactNode; canDrag: (a: CalEvent) => boolean; canReassign: boolean; onMove: (a: CalEvent, to: MoveTo) => void }) {
  const [drag, setDrag] = useState<DragTarget | null>(null)
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])

  const begin: DragApi['begin'] = (e, a, mode) => {
    if (e.button !== 0 || !canDrag(a)) return
    const touch = e.pointerType === 'touch'
    if (touch && !window.matchMedia('(min-width: 768px)').matches) return
    cleanup.current?.()
    const chip = e.currentTarget.getBoundingClientRect()
    const x0 = e.clientX
    const y0 = e.clientY
    const length = a.end - a.start
    // Where on the card it was grabbed, as a share of its height: the card's top follows the pointer from there.
    const grab = chip.height ? (y0 - chip.top) / chip.height : 0
    let active = false
    let last: DragTarget = { id: a.id, day: a.day, start: a.start, end: a.end, repId: a.repId }
    let timer = 0

    const targetAt = (x: number, y: number): DragTarget => {
      const el = document.elementFromPoint(x, y)
      if (mode === 'month') {
        const cell = el?.closest<HTMLElement>('[data-month-day]')
        const day = cell ? Number(cell.dataset.monthDay) : NaN
        return Number.isFinite(day) ? { ...last, day } : last
      }
      const col = el?.closest<HTMLElement>('[data-cal-day]')
      if (!col) return last
      const rep = col.dataset.calRep
      // A rep column the user may not plan in: stay in the last allowed one.
      if (rep && rep !== a.repId && !canReassign) return last
      const rect = col.getBoundingClientRect()
      const hourPx = rect.height / (DAY_END - DAY_START)
      const top = y - grab * Math.max(18, length * hourPx)
      const raw = DAY_START + (top - rect.top) / hourPx
      const start = Math.min(Math.max(DAY_START, Math.round(raw / SNAP) * SNAP), Math.max(DAY_START, DAY_END - length))
      return { id: a.id, day: Number(col.dataset.calDay), start, end: start + length, repId: rep || a.repId }
    }
    const show = (t: DragTarget) => {
      if (t.day === last.day && t.start === last.start && t.repId === last.repId && active) return
      last = t
      setDrag(t)
    }
    const activate = () => {
      active = true
      document.body.classList.add('select-none', 'cursor-grabbing')
      if (touch) navigator.vibrate?.(10)
      setDrag(last)
    }
    // Touch: once dragging, the finger must not scroll the page.
    const noScroll = (ev: TouchEvent) => active && ev.cancelable && ev.preventDefault()
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0)
      if (!active) {
        if (touch) {
          if (far > TOUCH_SLOP) end(false) // a swipe: let it scroll
          return
        }
        if (far < MOUSE_SLOP) return
        activate()
      }
      show(targetAt(ev.clientX, ev.clientY))
    }
    const up = (ev: PointerEvent) => ev.pointerId === e.pointerId && end(true)
    const cancel = (ev: PointerEvent) => ev.pointerId === e.pointerId && end(false)
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && end(false)
    const end = (drop: boolean) => {
      const was = active
      cleanup.current?.()
      if (!was) return
      swallowNextClick()
      setDrag(null)
      if (drop && (last.day !== a.day || last.start !== a.start || last.repId !== a.repId)) onMove(a, { day: last.day, start: last.start, repId: last.repId })
    }
    cleanup.current = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
      window.removeEventListener('touchmove', noScroll)
      document.body.classList.remove('select-none', 'cursor-grabbing')
      cleanup.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    if (touch) {
      window.addEventListener('touchmove', noScroll, { passive: false })
      timer = window.setTimeout(activate, LONG_PRESS_MS)
    }
  }

  return <DragCtx.Provider value={{ drag, canDrag, begin }}>{children}</DragCtx.Provider>
}
