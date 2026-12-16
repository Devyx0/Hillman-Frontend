/**
 * « Programmer » for a text: a date and time picker (tomorrow 8 h 30 by default) that hands back the ISO time. The
 * server sends it at that time, within the company's sending hours (Paramètres › Relances automatiques).
 */
import { useState } from 'react'
import { Clock, LoaderCircle } from 'lucide-react'
import { t } from '../i18n'
import { cn } from '../lib/utils'

const pad = (n: number) => String(n).padStart(2, '0')
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`

function tomorrowAt830() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(8, 30, 0, 0)
  return d
}

export function ScheduleSend({ disabled, busy, onSchedule, size = 'xs', label, align = 'left' }: { disabled?: boolean; busy?: boolean; onSchedule: (iso: string) => void | Promise<void>; size?: 'xs' | 'sm'; label?: boolean; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false)
  const [when, setWhen] = useState(() => local(tomorrowAt830()))
  const min = new Date(Date.now() + 2 * 60_000)
  const max = new Date(Date.now() + 90 * 864e5)
  const at = new Date(when)
  const valid = !Number.isNaN(at.getTime()) && at >= min && at <= max
  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn('btn btn-quiet', size === 'xs' ? 'btn-xs' : 'btn-sm')}
        aria-label={t("Programmer l'envoi")}
        title={t("Programmer l'envoi")}
        aria-expanded={open}
      >
        {busy ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
        {label && t('Programmer')}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className={cn('absolute bottom-full mb-1 z-50 w-64 bg-white rounded-lg border border-hairline shadow-xl p-3 space-y-2 menu-in', align === 'right' ? 'right-0' : 'left-0')}>
            <label className="flex flex-col gap-1">
              <span className="label-caps">{t('Envoyer le')}</span>
              <input type="datetime-local" value={when} min={local(min)} max={local(max)} onChange={(e) => setWhen(e.target.value)} className="form-input" />
            </label>
            <p className="text-2xs text-ink-mute">{t('Envoyé pendant les heures d’envoi de la compagnie.')}</p>
            <button
              type="button"
              disabled={!valid || busy}
              onClick={async () => {
                await onSchedule(at.toISOString())
                setOpen(false)
              }}
              className="btn btn-sm btn-primary w-full"
            >
              <Clock className="w-4 h-4" />
              {t('Programmer')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
