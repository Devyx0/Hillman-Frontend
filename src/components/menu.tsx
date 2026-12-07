/**
 * Button that opens a small menu under it (« Actions ▾ », « Soumissions ▾ »). Closes on a pick, an outside click
 * or Escape; arrow keys move between the items.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Icon } from './ui'
import { cn } from '../lib/utils'

export interface MenuItem {
  label: ReactNode
  icon?: Icon
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  /** Second line under the label (e.g. a quote's status and amount). */
  hint?: ReactNode
  /** Drawn at the right of the item (e.g. a status badge). */
  end?: ReactNode
  /** A line above the item, to group the menu. */
  divider?: boolean
  /** The current choice (highlighted). */
  active?: boolean
}

export function MenuButton({
  label,
  icon: IconC,
  items,
  header,
  footer,
  variant = 'secondary',
  align = 'right',
  width = 'w-60',
  badge,
}: {
  label: ReactNode
  icon?: Icon
  items: MenuItem[]
  header?: ReactNode
  footer?: ReactNode
  variant?: 'primary' | 'secondary'
  align?: 'left' | 'right'
  width?: string
  /** Small count next to the label (e.g. the number of quotes). */
  badge?: number
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus())
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
  }

  return (
    <div ref={root} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('btn btn-sm', variant === 'primary' ? 'btn-primary' : 'btn-secondary')}>
        {IconC && <IconC className="w-4 h-4" />}
        {label}
        {badge !== undefined && <span className={cn('min-w-5 h-5 px-1 rounded-full text-2xs font-bold tnum inline-flex items-center justify-center', variant === 'primary' ? 'bg-white/25 text-white' : 'bg-sand text-ink-secondary')}>{badge}</span>}
        <ChevronDown className={cn('w-4 h-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div ref={list} role="menu" onKeyDown={move} className={cn('absolute z-40 mt-1.5 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in', width, align === 'right' ? 'right-0' : 'left-0')}>
          {header}
          {items.map((it, i) => [
            it.divider && i > 0 ? <div key={`d${i}`} role="separator" className="my-1 border-t border-hairline" /> : null,
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
              aria-current={it.active || undefined}
              className={cn('w-full text-left px-3 py-2 text-sm flex items-center gap-2.5 hover:bg-sand focus:bg-sand focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed', it.danger ? 'text-tone-critical-ink' : it.active ? 'text-ink font-semibold bg-primary-wash/60' : 'text-ink-secondary')}
            >
              {it.icon && <it.icon className="w-4 h-4 shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{it.label}</span>
                {it.hint && <span className="block text-2xs text-ink-mute font-normal truncate">{it.hint}</span>}
              </span>
              {it.end}
            </button>,
          ])}
          {footer}
        </div>
      )}
    </div>
  )
}
