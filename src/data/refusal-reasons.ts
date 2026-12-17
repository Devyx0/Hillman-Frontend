/**
 * Refusal reasons of each company (Paramètres › Statuts): built-in ones (renamed or turned off by the admin) and the
 * company's own. Read once per company per session; screens subscribe with `useRefusalReasons`.
 *
 * A quote stores the reason's key (`refusal_reason_key`); its label comes from here, with the built-in French name as
 * the fallback while the list is loading or for a key the list no longer has.
 */
import { useEffect, useState } from 'react'
import * as api from '../api/endpoints'
import { REFUSAL_FR } from '../api/mappers'
import type { ApiRefusalReason, RefusalReason, Uuid } from '../api/types'

const LISTS = new Map<Uuid, ApiRefusalReason[]>()
const LOADING = new Map<Uuid, Promise<ApiRefusalReason[]>>()
const listeners = new Set<(company: Uuid) => void>()

/** The built-in reasons, as the server seeds them (used while the company's list is not loaded). */
export const BUILT_IN_REASONS: ApiRefusalReason[] = (['price_too_high', 'timeline_too_long', 'chose_other_contractor', 'project_postponed', 'other'] as const).map((key, i) => ({
  key,
  label: REFUSAL_FR[key],
  sort_order: i,
  is_system: true,
  is_active: true,
}))

export const refusalReasonsOf = (company: Uuid | undefined) => (company ? LISTS.get(company) : undefined)

/** Called with the company whose list changed (loaded or saved). */
export function onRefusalReasons(fn: (company: Uuid) => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

export function setRefusalReasons(company: Uuid, list: ApiRefusalReason[]) {
  LISTS.set(company, list)
  for (const fn of listeners) fn(company)
}

/** Reads the company's list once (again with `force`); a failed read is retried on the next call. */
export function loadRefusalReasons(company: Uuid, force = false): Promise<ApiRefusalReason[]> {
  const known = LISTS.get(company)
  if (known && !force) return Promise.resolve(known)
  let p = LOADING.get(company)
  if (!p || force) {
    p = api.listRefusalReasons(company).then(
      (list) => {
        LOADING.delete(company)
        setRefusalReasons(company, list)
        return list
      },
      (e) => {
        LOADING.delete(company)
        throw e
      },
    )
    LOADING.set(company, p)
  }
  return p
}

/** Label of a quote's reason: the company's name for the key, else the built-in French name. */
export function refusalLabel(company: Uuid | undefined, key: string | null | undefined, legacy?: RefusalReason | null, serverLabel?: string | null): string | undefined {
  if (!key && !legacy) return undefined
  const found = key ? refusalReasonsOf(company)?.find((r) => r.key === key) : undefined
  if (found) return found.label
  if (serverLabel) return serverLabel
  if (key && key in REFUSAL_FR) return REFUSAL_FR[key as RefusalReason]
  return legacy ? REFUSAL_FR[legacy] : undefined
}

/** The company's reasons (all of them, inactive included); the built-in list until the company's arrives. */
export function useRefusalReasons(company: Uuid | undefined): { reasons: ApiRefusalReason[]; loaded: boolean } {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!company) return
    const off = onRefusalReasons((c) => c === company && bump((n) => n + 1))
    loadRefusalReasons(company).catch(() => undefined)
    return off
  }, [company])
  const list = refusalReasonsOf(company)
  return { reasons: list ?? BUILT_IN_REASONS, loaded: !!list }
}

/**
 * Reasons a user may pick for quotes of these companies (active ones, in order). Quotes of several companies: the
 * reasons all of them have (by key), named as in the first company.
 */
export function useRefusalChoices(companies: Uuid[]): { key: string; label: string }[] {
  const ids = [...new Set(companies)].sort()
  const sig = ids.join(',')
  const [, bump] = useState(0)
  useEffect(() => {
    if (!sig) return
    const list = sig.split(',')
    const off = onRefusalReasons((c) => list.includes(c) && bump((n) => n + 1))
    for (const c of list) loadRefusalReasons(c).catch(() => undefined)
    return off
  }, [sig])
  const active = (c: Uuid) => (refusalReasonsOf(c) ?? BUILT_IN_REASONS).filter((r) => r.is_active)
  if (!ids.length) return BUILT_IN_REASONS
  const [first, ...rest] = ids.map(active)
  return first.filter((r) => rest.every((l) => l.some((x) => x.key === r.key))).map(({ key, label }) => ({ key, label }))
}

/** Clears the lists (sign-out / account switch). */
export function resetRefusalReasons() {
  LISTS.clear()
  LOADING.clear()
}
