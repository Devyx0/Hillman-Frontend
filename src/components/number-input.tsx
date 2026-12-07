/**
 * A number field with small up/down arrows inside its right edge (and ↑/↓ on the keyboard).
 * It is a drop-in for `<input>`: the arrows write the new value through the input itself, so the field's own
 * `onChange` (and `onBlur` save, when it has one) run exactly as if the value had been typed.
 * Keeps the field's decimal comma when it uses one; never goes below `min`.
 */
import { useRef, type InputHTMLAttributes, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../lib/utils'
import { t } from '../i18n'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'step' | 'min' | 'max'> & {
  step?: number
  min?: number
  max?: number
  /** Unit shown inside the field, left of the arrows (e.g. « $ »). */
  suffix?: ReactNode
  /** Classes of the wrapper (width, flex) — the input fills it. */
  wrapClassName?: string
}

const decimals = (s: string) => (s.includes('.') ? s.split('.')[1].length : 0)

/** Writes `value` into a React-controlled input so its onChange fires. */
function setNativeValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

export function NumberInput({ step = 1, min = 0, max, suffix, wrapClassName, className, onKeyDown, disabled, readOnly, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null)

  const bump = (dir: 1 | -1) => {
    const el = ref.current
    if (!el || disabled || readOnly) return
    const raw = el.value.replace(/[\s  $]/g, '')
    const comma = raw.includes(',')
    const norm = raw.replace(',', '.')
    const cur = Number.parseFloat(norm)
    const places = Math.max(decimals(String(step)), Number.isFinite(cur) ? decimals(norm) : 0)
    // Cents are kept: 1250,50 ↑ 1251,50.
    let next = (Number.isFinite(cur) ? cur : 0) + dir * step
    next = Math.max(min, max == null ? next : Math.min(max, next))
    const text = next.toFixed(places)
    setNativeValue(el, comma ? text.replace('.', ',') : text)
    // Keep focus in the field so a field that saves on blur saves the stepped value when the user leaves it.
    if (document.activeElement !== el) el.focus()
  }

  return (
    <div className={cn('relative inline-flex align-middle', wrapClassName)}>
      <input
        ref={ref}
        {...rest}
        disabled={disabled}
        readOnly={readOnly}
        className={cn('no-spin w-full', className, suffix ? 'pr-11' : 'pr-6')}
        onKeyDown={(e) => {
          if (rest.type !== 'number' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault()
            bump(e.key === 'ArrowUp' ? 1 : -1)
          }
          onKeyDown?.(e)
        }}
      />
      {suffix && <span className="pointer-events-none absolute right-6 top-1/2 -translate-y-1/2 text-xs text-ink-mute">{suffix}</span>}
      {!disabled && !readOnly && (
        <span className="absolute right-0.5 inset-y-0.5 flex flex-col w-4">
          {([1, -1] as const).map((dir) => {
            const Icon = dir > 0 ? ChevronUp : ChevronDown
            return (
              <button
                key={dir}
                type="button"
                tabIndex={-1}
                // mousedown would blur the field first (and save the old value): keep the focus where it is.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => bump(dir)}
                className="flex-1 min-h-0 flex items-center justify-center rounded-sm text-ink-faint hover:text-ink hover:bg-sand"
                aria-label={dir > 0 ? t('Augmenter') : t('Diminuer')}
              >
                <Icon className="w-3 h-3" />
              </button>
            )
          })}
        </span>
      )}
    </div>
  )
}
