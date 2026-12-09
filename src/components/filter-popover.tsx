/**
 * Generic « Filtres » button: a panel of dropdowns (one per field) and the active filters as removable chips.
 * A field's value '' means « all ».
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Filter, X } from 'lucide-react'
import { Dropdown } from './dropdown'
import { t } from '../i18n'
import { cn } from '../lib/utils'

export interface FilterField {
  key: string
  /** French label (translated on display). */
  label: string
  /** Label of the « all » choice. */
  all: string
  options: { value: string; label: string }[]
}
export type FilterValues = Record<string, string>

export function FilterPopover({
  fields,
  value,
  onChange,
  className,
  extra,
  extraActive = 0,
  onResetExtra,
  align = 'left',
  block = false,
}: {
  fields: FilterField[]
  value: FilterValues
  onChange: (v: FilterValues) => void
  className?: string
  /** Fields drawn above the dropdowns (e.g. a multi-choice status filter), with how many of them are active. */
  extra?: ReactNode
  extraActive?: number
  onResetExtra?: () => void
  /** Side the panel opens from (right: for a button at the end of a toolbar). */
  align?: 'left' | 'right'
  /** Phones: the button fills its box (beside « Trier »), and the panel opens from the left there. */
  block?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      // The dropdowns' lists are drawn in a portal: clicks there are not "outside".
      const target = e.target as Node
      if (!root.current?.contains(target) && !(target instanceof Element && target.closest('[role="listbox"]'))) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[role="listbox"]') && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const n = fields.filter((f) => value[f.key]).length + extraActive
  const cleared = Object.fromEntries(fields.map((f) => [f.key, '']))

  return (
    <div ref={root} className={cn('relative', className)}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('btn btn-md h-10', block && 'w-full sm:w-auto', n ? 'btn-primary' : 'btn-secondary bg-white')}>
        <Filter className="w-4 h-4" />
        {t('Filtres')}
        {n > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-white/25 text-2xs font-bold tnum inline-flex items-center justify-center">{n}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label={t('Filtres')} className={cn('absolute z-40 mt-1.5 w-[min(22rem,calc(100vw-2rem))] bg-white rounded-xl border border-hairline shadow-xl p-4 space-y-3 menu-in', align === 'right' ? (block ? 'left-0 sm:left-auto sm:right-0' : 'right-0') : 'left-0')}>
          {extra}
          {fields.map((f) => (
            <label key={f.key} className="block">
              <span className="label-caps block mb-1">{t(f.label)}</span>
              <Dropdown className="form-input h-9" value={value[f.key] ?? ''} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}>
                <option value="">{t(f.all)}</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Dropdown>
            </label>
          ))}
          <div className="flex justify-between gap-2 pt-1">
            <button type="button" className="btn btn-sm btn-ghost" disabled={!n} onClick={() => {
                onChange({ ...value, ...cleared })
                onResetExtra?.()
              }}>
              {t('Réinitialiser')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>
              {t('Fermer')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** The active filters as chips (× removes one). */
export function FilterChips({ fields, value, onChange }: { fields: FilterField[]; value: FilterValues; onChange: (v: FilterValues) => void }) {
  const active = fields.filter((f) => value[f.key])
  if (!active.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {active.map((f) => {
        const label = `${t(f.label)} : ${f.options.find((o) => o.value === value[f.key])?.label ?? value[f.key]}`
        return (
          <span key={f.key} className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-primary-wash text-primary-press text-xs font-semibold">
            {label}
            <button type="button" onClick={() => onChange({ ...value, [f.key]: '' })} className="p-0.5 rounded-full hover:bg-white/60" aria-label={t('Retirer le filtre {name}', { name: label })}>
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        )
      })}
      <button type="button" onClick={() => onChange({ ...value, ...Object.fromEntries(fields.map((f) => [f.key, ''])) })} className="text-xs font-semibold text-ink-mute hover:text-ink">
        {t('Tout effacer')}
      </button>
    </div>
  )
}
