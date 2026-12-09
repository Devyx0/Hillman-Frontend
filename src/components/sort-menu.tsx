import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { t } from '../i18n'
import { cn } from '../lib/utils'
import { MenuButton } from './menu'

export type SortState<K extends string> = { key: K; dir: 'asc' | 'desc' } | null

/**
 * « Trier » button for phones, where a list shows as cards and has no column headings to tap: a menu of the same
 * sorts as the table's headings. Picking the current sort again flips its direction; « Par défaut » clears it.
 * `onPick` is the table's own header handler, so both stay in step.
 */
export function SortMenu<K extends string>({ options, value, onPick, onClear, className }: { options: { key: K; label: string }[]; value: SortState<K>; onPick: (key: K) => void; onClear: () => void; className?: string }) {
  const current = value && options.find((o) => o.key === value.key)
  return (
    <MenuButton
      label={t('Trier')}
      className={className}
      align="right"
      width="w-56"
      triggerClassName={cn('btn btn-md h-10 w-full', current ? 'btn-primary' : 'btn-secondary bg-white')}
      trigger={
        <>
          {/* Sorted: only the one arrow that says the direction. */}
          {!value && <ArrowUpDown className="w-4 h-4" />}
          <span className="truncate">{current ? current.label : t('Trier')}</span>
          {value && (value.dir === 'asc' ? <ArrowUp className="w-3.5 h-3.5 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 shrink-0" />)}
        </>
      }
      items={[
        { label: t('Par défaut'), onSelect: onClear, active: !value },
        ...options.map((o, i) => ({
          label: o.label,
          divider: i === 0,
          active: value?.key === o.key,
          end: value?.key === o.key ? value.dir === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-ink-mute" /> : <ArrowDown className="w-3.5 h-3.5 text-ink-mute" /> : undefined,
          onSelect: () => onPick(o.key),
        })),
      ]}
    />
  )
}
