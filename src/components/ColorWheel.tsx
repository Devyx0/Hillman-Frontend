/**
 * Colour picker with a hue/saturation wheel, a brightness slider and a hex field.
 * The trigger is a round swatch; the wheel opens in a popover under it.
 */
import { useRef, useState, type PointerEvent } from 'react'
import { t } from '../i18n'
import { cn } from '../lib/utils'

type Hsv = { h: number; s: number; v: number }

function hsvToHex({ h, s, v }: Hsv) {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return '#' + [f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')
}

function hexToHsv(hex: string): Hsv {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return { h: 0, s: 0, v: 0.5 }
  const n = parseInt(m[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max }
}

const PRESETS = ['#2563eb', '#0891b2', '#16a34a', '#65a30d', '#d97706', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#1f2937', '#78716c']
const SIZE = 192

export function ColorWheel({ value, onChange, label, align = 'left' }: { value: string; onChange: (hex: string) => void; label: string; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false)
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value))
  const [hexDraft, setHexDraft] = useState(value)
  const wheel = useRef<HTMLDivElement>(null)

  const show = () => {
    setHsv(hexToHsv(value))
    setHexDraft(value)
    setOpen(true)
  }
  const apply = (next: Hsv) => {
    setHsv(next)
    const hex = hsvToHex(next)
    setHexDraft(hex)
    onChange(hex)
  }
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = wheel.current!.getBoundingClientRect()
    const dx = e.clientX - (box.left + box.width / 2)
    const dy = e.clientY - (box.top + box.height / 2)
    // 0° at the top, clockwise: the same as the conic gradient.
    const h = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
    const s = Math.min(1, Math.hypot(dx, dy) / (box.width / 2))
    apply({ h, s, v: hsv.v || 1 })
  }
  const r = (hsv.s * SIZE) / 2
  const rad = (hsv.h * Math.PI) / 180
  const pure = hsvToHex({ h: hsv.h, s: hsv.s, v: 1 })

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        className="block w-7 h-7 rounded-full border-2 border-white shadow-[0_0_0_1px_var(--color-hairline-strong)] hover:scale-110 transition-transform"
        style={{ backgroundColor: value }}
      />
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label={label} className={cn('absolute top-full mt-2 z-50 w-[224px] bg-white rounded-xl border border-hairline shadow-xl p-4 space-y-3 menu-in', align === 'right' ? 'right-0' : 'left-0')}>
            <div
              ref={wheel}
              className="relative mx-auto rounded-full cursor-crosshair touch-none select-none"
              style={{
                width: SIZE,
                height: SIZE,
                background: 'radial-gradient(circle closest-side, #fff, rgba(255,255,255,0)), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                pick(e)
              }}
              onPointerMove={(e) => e.buttons === 1 && pick(e)}
            >
              {/* Brightness: darkens the whole wheel. */}
              <div className="absolute inset-0 rounded-full bg-black pointer-events-none" style={{ opacity: 1 - hsv.v }} />
              <span
                className="absolute w-4 h-4 -ml-2 -mt-2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)] pointer-events-none"
                style={{ left: SIZE / 2 + r * Math.sin(rad), top: SIZE / 2 - r * Math.cos(rad), backgroundColor: value }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(hsv.v * 100)}
              onChange={(e) => apply({ ...hsv, v: Number(e.target.value) / 100 })}
              aria-label={t('Luminosité')}
              className="w-full h-2 rounded-full appearance-none cursor-pointer"
              style={{ background: `linear-gradient(to right, #000, ${pure})` }}
            />
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => apply(hexToHsv(c))} className={cn('w-5 h-5 rounded-full border border-black/10', c === value.toLowerCase() && 'ring-2 ring-offset-1 ring-ink')} style={{ backgroundColor: c }} />
              ))}
            </div>
            <label className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md border border-hairline shrink-0" style={{ backgroundColor: value }} />
              <input
                value={hexDraft}
                onChange={(e) => {
                  setHexDraft(e.target.value)
                  const v = e.target.value.trim()
                  if (/^#?[0-9a-f]{6}$/i.test(v)) {
                    const hex = (v.startsWith('#') ? v : '#' + v).toLowerCase()
                    setHsv(hexToHsv(hex))
                    onChange(hex)
                  }
                }}
                className="form-input h-8 font-mono text-xs uppercase"
                aria-label={t('Code couleur')}
                maxLength={7}
              />
            </label>
          </div>
        </>
      )}
    </div>
  )
}
