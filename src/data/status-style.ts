/**
 * Display name and colour of each quote status and lead stage, set in Paramètres → Statuts.
 * The backend keeps a fixed set of statuses and stages and has no setting for their names or colours,
 * so these are saved in this browser (localStorage). The key (the French status name) never changes:
 * only what is shown does.
 */
import type { CSSProperties } from 'react'
import type { Tone } from './mock'
import { commit } from './store'
import { t } from '../i18n'

export type StyleKind = 'quote' | 'lead'
export interface StatusStyle {
  /** Name shown instead of the built-in one. */
  label?: string
  /** "#rrggbb". */
  color?: string
}

const KEY = 'hc.status-styles.v1'

function load(): Record<StyleKind, Record<string, StatusStyle>> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { quote: raw.quote ?? {}, lead: raw.lead ?? {} }
  } catch {
    return { quote: {}, lead: {} }
  }
}

export const STATUS_STYLES = load()

export function saveStatusStyles(kind: StyleKind, map: Record<string, StatusStyle>) {
  STATUS_STYLES[kind] = map
  try {
    localStorage.setItem(KEY, JSON.stringify(STATUS_STYLES))
  } catch {
    /* private mode: kept for this visit only */
  }
  commit()
}

/**
 * With the server, the quote statuses' names and colours are the company's (data/quote-statuses registers this): for
 * the given company, else the company shown. undefined: not known, the ones above apply.
 */
let serverQuoteStyle: ((key: string, company?: string) => StatusStyle | undefined) | null = null
export const setServerQuoteStyle = (fn: typeof serverQuoteStyle) => {
  serverQuoteStyle = fn
}
const styleOf = (kind: StyleKind, key: string, company?: string) => (kind === 'quote' && serverQuoteStyle?.(key, company)) || STATUS_STYLES[kind][key]

/** The name shown for a status / stage: the custom one, else the built-in (translated). `company`: a quote's company. */
export const styleLabel = (kind: StyleKind, key: string, company?: string) => styleOf(kind, key, company)?.label?.trim() || t(key)
/** The custom colour, undefined when the built-in tone is used. */
export const styleColor = (kind: StyleKind, key: string, company?: string) => styleOf(kind, key, company)?.color

/** Hex of each built-in tone: the colour the picker starts from. */
export const TONE_HEX: Record<Tone, string> = {
  info: '#2563eb',
  accent: '#1f2937',
  warn: '#d97706',
  good: '#16a34a',
  critical: '#dc2626',
  neutral: '#78716c',
}

/** Lead stages in funnel order, with their built-in tone (keys are the UI lead statuses). */
export const LEAD_STAGE_KEYS: { key: string; tone: Tone }[] = [
  { key: 'Nouveau', tone: 'warn' },
  { key: 'Contacté', tone: 'info' },
  { key: 'Qualifié', tone: 'info' },
  { key: 'RDV réservé', tone: 'good' },
  { key: 'Soumission créée', tone: 'accent' },
  { key: 'Soumission envoyée', tone: 'info' },
  { key: 'Relance requise', tone: 'warn' },
  { key: 'Signé (client)', tone: 'good' },
  { key: 'Refusé', tone: 'critical' },
  { key: 'Non qualifié', tone: 'neutral' },
]
/** Key of a lead's stage index (leadStage(): -1 = disqualified, 0–3 set by hand, 4–8 the quote stages). */
export const leadStageKey = (stage: number) => (stage < 0 ? 'Non qualifié' : (LEAD_STAGE_KEYS[stage]?.key ?? 'Nouveau'))

const rgb = (hex: string) => {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
/** Pill tint for a custom colour: light background, darker text of the same hue. */
export function tintStyle(hex: string): CSSProperties {
  const [r, g, b] = rgb(hex)
  const dark = (c: number) => Math.round(c * 0.55)
  return { backgroundColor: `rgba(${r}, ${g}, ${b}, 0.14)`, color: `rgb(${dark(r)}, ${dark(g)}, ${dark(b)})` }
}
