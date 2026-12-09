/**
 * Leads list filters: one « Filtres » button opening a panel (owner, date received, source, city, company), with
 * the active filters shown as removable chips under the toolbar.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Filter, X } from 'lucide-react'
import { Dropdown } from './dropdown'
import { COMPANIES, repById, type Lead, ALL_COMPANIES } from '../data/mock'
import { EMPTY_LEAD_FILTERS, RECEIVED_LABEL, activeCount, type LeadFilterValues } from '../lib/lead-filter'
import { t } from '../i18n'
import { cn } from '../lib/utils'

export function LeadFilters({ value, onChange, leads, sources, showCompany, className }: { value: LeadFilterValues; onChange: (f: LeadFilterValues) => void; leads: Lead[]; sources: string[]; showCompany: boolean; className?: string }) {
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

  // Owners and cities offered: the ones present on the leads in view.
  const owners = useMemo(() => [...new Set(leads.map((l) => l.repId).filter((x): x is string => !!x))].map((id) => ({ id, name: repById(id)?.name ?? '—' })).sort((a, b) => a.name.localeCompare(b.name)), [leads])
  const cities = useMemo(() => [...new Set(leads.map((l) => l.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [leads])
  const set = <K extends keyof LeadFilterValues>(k: K, v: LeadFilterValues[K]) => onChange({ ...value, [k]: v })
  const n = activeCount(value)

  return (
    <div ref={root} className={cn('relative', className)}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('btn btn-md h-10 w-full md:w-auto', n ? 'btn-primary' : 'btn-secondary bg-white')}>
        <Filter className="w-4 h-4" />
        {t('Filtres')}
        {n > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-white/25 text-2xs font-bold tnum inline-flex items-center justify-center">{n}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label={t('Filtres')} className="absolute z-40 left-0 md:left-auto md:right-0 mt-1.5 w-[min(22rem,calc(100vw-2rem))] bg-white rounded-xl border border-hairline shadow-xl p-4 space-y-3 menu-in">
          <FilterRow label={t('Responsable')}>
            <Dropdown className="form-input h-9" value={value.owner} onChange={(e) => set('owner', e.target.value)}>
              <option value="">{t('Tous')}</option>
              <option value="none">{t('Non assigné')}</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Dropdown>
          </FilterRow>
          <FilterRow label={t('Créé le')}>
            <Dropdown className="form-input h-9" value={value.received} onChange={(e) => set('received', e.target.value as LeadFilterValues['received'])}>
              <option value="">{t('En tout temps')}</option>
              {(Object.keys(RECEIVED_LABEL) as (keyof typeof RECEIVED_LABEL)[]).map((k) => (
                <option key={k} value={k}>
                  {t(RECEIVED_LABEL[k])}
                </option>
              ))}
            </Dropdown>
          </FilterRow>
          <FilterRow label={t('Source')}>
            <Dropdown className="form-input h-9" value={value.source} onChange={(e) => set('source', e.target.value)}>
              <option value="">{t('Toutes les sources')}</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {t(s)}
                </option>
              ))}
            </Dropdown>
          </FilterRow>
          <FilterRow label={t('Ville')}>
            <Dropdown className="form-input h-9" value={value.city} onChange={(e) => set('city', e.target.value)}>
              <option value="">{t('Toutes les villes')}</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Dropdown>
          </FilterRow>
          {showCompany && (
            <FilterRow label={t('Compagnie')}>
              <Dropdown className="form-input h-9" value={value.company} onChange={(e) => set('company', e.target.value)}>
                <option value="">{t('Toutes les compagnies')}</option>
                {COMPANIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Dropdown>
            </FilterRow>
          )}
          <div className="flex justify-between gap-2 pt-1">
            <button type="button" className="btn btn-sm btn-ghost" disabled={!n} onClick={() => onChange(EMPTY_LEAD_FILTERS)}>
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

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="label-caps block mb-1">{label}</span>
      {children}
    </label>
  )
}

/** The active filters as chips (× removes one). */
export function LeadFilterChips({ value, onChange }: { value: LeadFilterValues; onChange: (f: LeadFilterValues) => void }) {
  const chips: { key: keyof LeadFilterValues; label: string }[] = []
  if (value.owner) chips.push({ key: 'owner', label: `${t('Responsable')} : ${value.owner === 'none' ? t('Non assigné') : (repById(value.owner)?.name ?? '—')}` })
  if (value.received) chips.push({ key: 'received', label: `${t('Créé le')} : ${t(RECEIVED_LABEL[value.received])}` })
  if (value.source) chips.push({ key: 'source', label: `${t('Source')} : ${t(value.source)}` })
  if (value.city) chips.push({ key: 'city', label: `${t('Ville')} : ${value.city}` })
  if (value.company) chips.push({ key: 'company', label: `${t('Compagnie')} : ${ALL_COMPANIES.find((c) => c.id === value.company)?.name ?? value.company}` })
  if (!chips.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-primary-wash text-primary-press text-xs font-semibold">
          {c.label}
          <button type="button" onClick={() => onChange({ ...value, [c.key]: '' })} className="p-0.5 rounded-full hover:bg-white/60" aria-label={t('Retirer le filtre {name}', { name: c.label })}>
            <X className="w-3.5 h-3.5" />
          </button>
        </span>
      ))}
      <button type="button" onClick={() => onChange(EMPTY_LEAD_FILTERS)} className="text-xs font-semibold text-ink-mute hover:text-ink">
        {t('Tout effacer')}
      </button>
    </div>
  )
}
