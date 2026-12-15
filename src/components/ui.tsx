import { useCallback, useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode, type Ref } from 'react'
import { Bot, ChevronLeft, ChevronRight, ExternalLink, Mail, MessageSquare, Phone, StickyNote, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { COMPANY_NAMES, STATUS_TONE, companyById, repById, type CompanyId, type Tone } from '../data/mock'
import { getLang, locale, t } from '../i18n'
import { cn } from '../lib/utils'
import { LOGOS } from '../assets/logos'
import { styleColor, styleLabel, tintStyle } from '../data/status-style'

export type Icon = ComponentType<{ className?: string }>

/* ── Brand ─────────────────────────────────────────────────────────────── */

/** Mockup: `PN`. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('w-8 h-8', className)} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--color-primary)" />
      <path d="M7 17.5 16 9l9 8.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11 16v7h10v-7" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" opacity=".55" />
    </svg>
  )
}

/** Mockup: `z0`. */
export function Wordmark({ className, sub = true }: { className?: string; sub?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="leading-none">
        <span className="block text-[1.05rem] font-semibold tracking-tight text-ink">Hillman</span>
        {sub && <span className="block text-2xs font-semibold uppercase tracking-eyebrow text-ink-mute mt-0.5">{t('Centrale')}</span>}
      </span>
    </span>
  )
}

/** Mockup: `ls`. */
export function CompanyLogo({ id, className }: { id: CompanyId; className?: string }) {
  return <img src={LOGOS[id]} alt={COMPANY_NAMES[id]} className={cn('object-contain object-left select-none', className)} draggable={false} />
}

/** Renders `*text*` segments in the italic serif accent (mockup: `D0`). */
export function AccentText({ text }: { text: string }) {
  const parts = text.split('*')
  if (parts.length === 1) return <>{text}</>
  if (parts.length % 2 === 0) return <>{parts.join('')}</>
  return <>{parts.map((p, i) => (i % 2 === 1 ? <em key={i} className="accent-serif">{p}</em> : p))}</>
}

/* ── Page scaffolding ──────────────────────────────────────────────────── */

/** Mockup: `qa`. */
export function Page({ children, className, wide }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn('p-4 md:p-8 mx-auto space-y-6', wide ? 'max-w-[1680px]' : 'max-w-screen-2xl', className)}>{children}</div>
}

/** Mockup: `Hs`. `title` supports `*accent*` markup. */
export function PageHeader({ title, subtitle, eyebrow, actions }: { title: string; subtitle?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode }) {
  return (
    // Title above the actions until lg: beside the tablet sidebar (768–1023) there is no room for both on one line.
    <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow text-ink-mute mb-1.5">{eyebrow}</p>}
        <h1 className="text-2xl md:text-3xl font-semibold text-ink tracking-tight">
          <AccentText text={title} />
        </h1>
        {subtitle && <p className="text-sm text-ink-mute mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}

/** Mockup: `ut`. */
export function Card({ children, className, title, icon: IconC, actions, pad = true, ref, style }: { children?: ReactNode; className?: string; title?: ReactNode; icon?: Icon; actions?: ReactNode; pad?: boolean; ref?: Ref<HTMLElement>; style?: CSSProperties }) {
  return (
    // A column: the body takes the card's full height when the card is stretched (a grid row), so a scroll area in it
    // can reach the bottom edge.
    <section ref={ref} style={style} className={cn('bg-white rounded-xl shadow-card overflow-hidden flex flex-col', className)}>
      {title && (
        <header className="px-5 py-3.5 border-b border-hairline flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2 min-w-0">
            {IconC && <IconC className="w-4 h-4 text-ink-mute shrink-0" />}
            <span className="truncate">{title}</span>
          </h3>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={cn('flex-1 min-h-0', pad && 'p-5')}>{children}</div>
    </section>
  )
}

/** KPI tile (mockup: `Ml`). */
export function Stat({ label, value, sub, icon: IconC, delta, tone, iconSide }: { label: ReactNode; value: ReactNode; sub?: ReactNode; icon?: Icon; delta?: number; tone?: 'dark' | 'accent'; iconSide?: boolean }) {
  const dark = tone === 'dark'
  const inverse = dark || tone === 'accent'
  if (iconSide && IconC)
    // Large icon on the left, the figure beside it (dashboard tiles).
    return (
      // The larger sizes (md) apply only when the tile itself is at least 15rem wide: beside the tablet sidebar the
      // tiles are narrow, so they keep the phone sizes and the label wraps instead of being cut.
      <div className="@container min-w-0 rounded-xl bg-white shadow-card">
        {/* Under 12rem (three tiles beside the tablet sidebar): icon above the figure, so the label keeps its width. */}
        <div className="p-4 md:@[15rem]:p-5 flex flex-col items-start @[12rem]:flex-row @[12rem]:items-center gap-3 md:@[15rem]:gap-4 min-w-0">
          <span className="shrink-0 w-11 h-11 md:@[15rem]:w-14 md:@[15rem]:h-14 rounded-xl bg-primary-wash text-primary-press flex items-center justify-center">
            <IconC className="w-5 h-5 md:@[15rem]:w-7 md:@[15rem]:h-7" />
          </span>
          <div className="min-w-0">
            {/* 20 % under the text-3xl / text-4xl, 2xs and xs sizes. */}
            <p className="text-[1.5rem] md:@[15rem]:text-[1.8rem] font-semibold tracking-tight tnum leading-none text-ink whitespace-nowrap">{value}</p>
            <p className="label-caps !text-[calc(var(--text-2xs)*0.8)] leading-tight mt-1.5 line-clamp-2">{label}</p>
            {sub && <p className="text-[0.6rem] text-ink-mute truncate mt-0.5">{sub}</p>}
          </div>
        </div>
      </div>
    )
  return (
    <div className={cn('rounded-xl p-4 md:p-5 flex flex-col gap-2 min-w-0', dark ? 'bg-ink text-white' : tone === 'accent' ? 'bg-primary text-white' : 'bg-white shadow-card')}>
      <div className="flex items-center justify-between gap-2">
        <p className={cn('label-caps leading-tight', inverse && 'text-white/70')}>{label}</p>
        {IconC && <IconC className={cn('w-4 h-4 shrink-0', inverse ? 'text-white/70' : 'text-ink-faint')} />}
      </div>
      <p className="text-2xl md:text-[1.75rem] font-semibold tracking-tight tnum leading-none">{value}</p>
      <div className="flex items-center gap-2 text-xs min-h-[1.125rem]">
        {delta !== undefined && (
          <span className={cn('font-semibold tnum', inverse ? 'text-white' : delta >= 0 ? 'text-tone-good-ink' : 'text-tone-critical-ink')}>
            {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toLocaleString(locale())}
            {getLang() === 'en' ? '%' : ' %'}
          </span>
        )}
        {sub && <span className={cn('truncate', inverse ? 'text-white/70' : 'text-ink-mute')}>{sub}</span>}
      </div>
    </div>
  )
}

/* ── Badges ────────────────────────────────────────────────────────────── */

const TONE_CLASS: Record<Tone, string> = {
  neutral: 'bg-tone-neutral-soft text-tone-neutral-ink',
  info: 'bg-primary-wash text-primary-press',
  accent: 'bg-ink text-white',
  warn: 'bg-tone-warn-soft text-tone-warn-ink',
  good: 'bg-tone-good-soft text-tone-good-ink',
  critical: 'bg-tone-critical-soft text-tone-critical-ink',
}
const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-tone-neutral',
  info: 'bg-primary',
  accent: 'bg-white',
  warn: 'bg-tone-warn',
  good: 'bg-tone-good',
  critical: 'bg-tone-critical',
}

/** Mockup: `sa`. */
export function Badge({ tone = 'neutral', children, dot, className, color }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string; color?: string }) {
  // A custom colour (Paramètres → Statuts) replaces the tone.
  return (
    <span className={cn('inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap', !color && TONE_CLASS[tone], className)} style={color ? tintStyle(color) : undefined}>
      {dot && <span className={cn('w-1.5 h-1.5 rounded-full', !color && TONE_DOT[tone])} style={color ? { backgroundColor: color } : undefined} />}
      {children}
    </span>
  )
}

/** « Logicia »: a quote imported from the old system (is_migrated), view and download only. Same word in both languages. */
export function OldBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center px-1.5 py-px rounded text-2xs font-bold uppercase tracking-wide whitespace-nowrap bg-tone-neutral-soft text-tone-neutral-ink align-middle', className)}
      title={t('Ancienne soumission importée : consultation et téléchargement seulement.')}
    >
      Logicia
    </span>
  )
}

/** Quote status pill (mockup: `Os`). */
/** `company`: the quote's company, whose names and colours apply (with the server); else the company shown. */
export function StatusBadge({ status, company, className }: { status: string; company?: string; className?: string }) {
  return (
    <Badge tone={STATUS_TONE[status]} color={styleColor('quote', status, company)} dot className={className}>
      {styleLabel('quote', status, company)}
    </Badge>
  )
}

/** The status's tint (background and text), for pills drawn outside Badge (the quotes table's status menu). */
export const statusToneClass = (status: string, company?: string) => (styleColor('quote', status, company) ? '' : TONE_CLASS[STATUS_TONE[status] ?? 'neutral'])
/** Inline tint when the status has a custom colour. */
export const statusToneStyle = (status: string, company?: string) => {
  const c = styleColor('quote', status, company)
  return c ? tintStyle(c) : undefined
}

/** Mockup: `ql`. */
export function CompanyBadge({ id, full, className }: { id: string; full?: boolean; className?: string }) {
  const c = companyById(id)
  return <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-semibold border whitespace-nowrap', c.tone, className)}>{full ? c.name : t(c.short)}</span>
}

/* ── Avatars ───────────────────────────────────────────────────────────── */

const AVATAR_SIZE = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-6 h-6 text-[10px]',
  md: 'w-8 h-8 text-xs',
  lg: 'w-11 h-11 text-sm',
  xl: 'w-14 h-14 text-lg',
}
export type AvatarSize = keyof typeof AVATAR_SIZE

const initials = (name: string) =>
  name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase()

/** Mockup: `Sn`. Colour is hashed from the name unless given. */
export function Avatar({ name, size = 'sm', color, className }: { name: string; size?: AvatarSize; color?: string; className?: string }) {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 10
  const c = color ?? `data-${h + 1}`
  return (
    <span className={cn('rounded-full shrink-0 inline-flex items-center justify-center font-bold select-none', AVATAR_SIZE[size], `bg-${c} text-${c}-ink`, className)} title={name}>
      {initials(name)}
    </span>
  )
}

/** Mockup: `Tt`. */
export function RepAvatar({ id, size = 'sm', className }: { id: string; size?: AvatarSize; className?: string }) {
  // Unassigned (or a person not loaded): a neutral avatar instead of a crash.
  const rep = repById(id) ?? { name: '—', color: 'sand' }
  return <Avatar name={rep.name} size={size} color={rep.color} className={className} />
}

/** Mockup: `Cd`. */
/**
 * A person's name that opens their record (client or lead), with a small ↗ arrow after it. Sized by the text around it.
 * Without `to` (no record, or not allowed to open it) it is plain text.
 */
export function RecordLink({ to, children, className, title }: { to?: string; children: ReactNode; className?: string; title?: string }) {
  if (!to) return <span className={cn('min-w-0', className)}>{children}</span>
  return (
    <Link to={to} title={title} className={cn('group inline-flex items-center gap-[0.2em] min-w-0 max-w-full hover:text-primary-press', className)}>
      <span className="truncate group-hover:underline underline-offset-4 decoration-from-font">{children}</span>
      <ExternalLink className="w-[0.8em] h-[0.8em] shrink-0 text-ink-mute group-hover:text-primary-press" aria-hidden />
    </Link>
  )
}

export function RepName({ id, size = 'sm' }: { id: string; size?: AvatarSize }) {
  const rep = repById(id) ?? { name: t('Non assigné') }
  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <RepAvatar id={id} size={size} />
      <span className="truncate">{rep.name}</span>
    </span>
  )
}

/* ── Tabs / drawer / form bits ─────────────────────────────────────────── */

export interface TabItem<T extends string = string> {
  value: T
  label: ReactNode
  icon?: Icon
  /** A number, or « … » while it loads. */
  count?: number | string
  /** A thin separator before this tab, to set it apart from the ones on its left. */
  divider?: boolean
}

/** Segmented tabs (mockup: `Gs`). */
export function Tabs<T extends string = string>({ tabs, value, onChange, className }: { tabs: TabItem<T>[]; value: T; onChange: (v: T) => void; className?: string }) {
  // Phones and tablets (below xl): swipe or use the arrows (left once scrolled, right until the end). From xl it scrolls as before, no arrows.
  const row = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const measure = useCallback(() => {
    const el = row.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    setEdges({ left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 })
  }, [])
  useEffect(() => {
    const el = row.current
    if (!el) return
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [measure, tabs.length])
  const step = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * Math.max(120, row.current.clientWidth * 0.6), behavior: 'smooth' })
  const arrow = 'xl:hidden absolute inset-y-0 z-10 w-10 flex items-center text-ink-secondary'

  return (
    <div className={cn('relative inline-flex max-w-full bg-white rounded-lg shadow-card overflow-hidden', className)}>
      <div ref={row} className="flex items-center gap-1 p-1 min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:[scrollbar-width:auto] xl:[&::-webkit-scrollbar]:block" role="tablist">
        {tabs.map((t) => [
          t.divider && <span key={`${t.value}-divider`} className="w-px h-6 bg-ink-faint/70 mx-1.5 shrink-0" aria-hidden />,
          <button
            key={t.value}
            role="tab"
            aria-selected={value === t.value}
            onClick={() => onChange(t.value)}
            className={cn('flex items-center gap-1.5 px-3 h-8 rounded-md text-sm font-semibold whitespace-nowrap transition-colors', value === t.value ? 'bg-ink text-white' : 'text-ink-mute hover:text-ink hover:bg-sand')}
          >
            {t.icon && <t.icon className="w-3.5 h-3.5" />}
            {t.label}
            {t.count !== undefined && <span className={cn('tnum text-2xs px-1.5 rounded-full', value === t.value ? 'bg-white/20' : 'bg-sand text-ink-mute')}>{t.count}</span>}
          </button>,
        ])}
      </div>
      {edges.left && (
        <button type="button" onClick={() => step(-1)} aria-label={t('Précédent')} className={cn(arrow, 'left-0 justify-start pl-1.5 bg-gradient-to-r from-white from-60% to-transparent')}>
          <ChevronLeft className="w-4 h-4" />
        </button>
      )}
      {edges.right && (
        <button type="button" onClick={() => step(1)} aria-label={t('Suivant')} className={cn(arrow, 'right-0 justify-end pr-1.5 bg-gradient-to-l from-white from-60% to-transparent')}>
          <ChevronRight className="w-4 h-4" />
        </button>
      )}
    </div>
  )
}

/** Channel → icon (mockup: `_0`). */
export const CHANNEL_ICONS: Record<string, Icon> = {
  sms: MessageSquare,
  email: Mail,
  call: Phone,
  ai: Bot,
  note: StickyNote,
  task: Phone,
  wait: StickyNote,
}

/** Right-side drawer (mockup: `Gi`). */
export function Drawer({ open, onClose, title, children, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className={cn('relative w-full h-full bg-white shadow-float flex flex-col menu-in', width)}>
        <header className="h-14 px-5 border-b border-hairline flex items-center justify-between shrink-0">
          <h3 className="text-md font-semibold text-ink">{title}</h3>
          <button onClick={onClose} aria-label={t('Fermer')} className="p-1.5 rounded-md text-ink-mute hover:bg-sand">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

/** Labelled form field (mockup: `we`). */
export function Field({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1 min-w-0', className)}>
      <span className="label-caps">{label}</span>
      {children}
    </label>
  )
}

/** Empty state (mockup: `Ts`). */
export function Empty({ icon: IconC, title, children }: { icon: Icon; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 gap-2">
      <IconC className="w-8 h-8 text-ink-faint" />
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children && <p className="text-xs text-ink-mute max-w-xs">{children}</p>}
    </div>
  )
}

/**
 * Sort mark of a table header: two small stacked chevrons. Unsorted, both are faint; sorted, the chevron of the
 * direction is dark and the other one fades.
 */
export function SortIcon({ dir }: { dir?: 'asc' | 'desc' | null }) {
  return (
    <svg viewBox="0 0 10 14" className="w-2.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 5.25 5 2.25l3 3" className={dir === 'asc' ? 'text-ink' : 'text-ink-faint'} style={{ opacity: dir === 'desc' ? 0.35 : 1 }} />
      <path d="M2 8.75 5 11.75l3-3" className={dir === 'desc' ? 'text-ink' : 'text-ink-faint'} style={{ opacity: dir === 'asc' ? 0.35 : 1 }} />
    </svg>
  )
}
