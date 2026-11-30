/**
 * Address search with a map, for the job-site address of a quote (Google Maps: Maps JavaScript API + Places API
 * (New), key in VITE_GOOGLE_MAPS_API_KEY).
 *
 * Fallback: with no key, or when Google does not load or rejects the key, the search and the map are not shown and
 * the address is typed by hand in the fields under it (they always stay editable). Picking a suggestion only fills
 * those fields; nothing is saved until the section's « Enregistrer ».
 */
import { useEffect, useRef, useState } from 'react'
import { CircleAlert, ExternalLink, LoaderCircle, MapPin, Search } from 'lucide-react'
import { GOOGLE_MAPS_KEY } from '../api/config'
import { getLang, t } from '../i18n'
import { cn } from '../lib/utils'

export interface PickedAddress {
  civic: string
  street: string
  city: string
  postal: string
  /** Province code (QC…), when known. */
  province: string
  lat: number
  lon: number
  label: string
}

// ── Google Maps loading (minimal types: only what this file uses) ────────────
interface LatLng {
  lat(): number
  lng(): number
}
interface AddressComponent {
  longText: string | null
  shortText: string | null
  types: string[]
}
interface Place {
  fetchFields(o: { fields: string[] }): Promise<unknown>
  addressComponents?: AddressComponent[]
  location?: LatLng | null
  formattedAddress?: string | null
}
interface Suggestion {
  placePrediction: { text: { text: string }; placeId: string; toPlace(): Place } | null
}
interface PlacesLib {
  AutocompleteSuggestion: { fetchAutocompleteSuggestions(r: Record<string, unknown>): Promise<{ suggestions: Suggestion[] }> }
  AutocompleteSessionToken: new () => object
}
interface MapsLib {
  Map: new (el: HTMLElement, o: Record<string, unknown>) => { setCenter(p: unknown): void; setZoom(z: number): void }
}
interface MarkerLib {
  Marker: new (o: Record<string, unknown>) => { setPosition(p: unknown): void; setMap(m: unknown): void }
}
interface GoogleNS {
  maps: { importLibrary(name: string): Promise<unknown> }
}
type Win = Window & { google?: GoogleNS; gm_authFailure?: () => void; __hillmanMapsReady?: () => void }

let loading: Promise<GoogleNS> | null = null
/** Set when Google rejects the key (wrong key, API not enabled, address not allowed). */
let rejected = false
const rejectListeners = new Set<() => void>()

/** Load the Maps JavaScript API once (dynamic library import). Rejects when there is no key or it cannot load. */
function loadGoogle(): Promise<GoogleNS> {
  const w = window as Win
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error('no key'))
  if (rejected) return Promise.reject(new Error('key rejected'))
  if (w.google?.maps?.importLibrary) return Promise.resolve(w.google)
  if (loading) return loading
  loading = new Promise<GoogleNS>((resolve, reject) => {
    w.gm_authFailure = () => {
      rejected = true
      rejectListeners.forEach((l) => l())
    }
    w.__hillmanMapsReady = () => (w.google ? resolve(w.google) : reject(new Error('google missing')))
    const s = document.createElement('script')
    const params = new URLSearchParams({ key: GOOGLE_MAPS_KEY, v: 'weekly', loading: 'async', callback: '__hillmanMapsReady', language: getLang() === 'en' ? 'en' : 'fr', region: 'CA' })
    s.src = `https://maps.googleapis.com/maps/api/js?${params}`
    s.async = true
    s.onerror = () => {
      loading = null
      reject(new Error('script failed'))
    }
    document.head.appendChild(s)
  })
  return loading
}

/** The job site is around Québec City: suggestions are biased there and limited to Canada. */
const BIAS = { center: { lat: 46.81, lng: -71.21 }, radius: 50000 }

function toPicked(place: Place, label: string): PickedAddress {
  const get = (type: string, short = false) => {
    const c = place.addressComponents?.find((x) => x.types.includes(type))
    return (short ? c?.shortText : c?.longText) ?? ''
  }
  const city = get('locality') || get('sublocality') || get('postal_town') || get('administrative_area_level_3')
  const postal = get('postal_code').toUpperCase().replace(/^([A-Z]\d[A-Z])\s*(\d[A-Z]\d)$/, '$1 $2')
  return {
    civic: get('street_number'),
    street: get('route'),
    city,
    postal,
    province: get('administrative_area_level_1', true),
    lat: place.location?.lat() ?? 0,
    lon: place.location?.lng() ?? 0,
    label: place.formattedAddress ?? label,
  }
}

/** « Ouvrir dans Google Maps » for an address (no key needed). */
export function GoogleMapsLink({ address }: { address: string }) {
  if (!address.trim()) return null
  return (
    <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-press hover:underline normal-case tracking-normal">
      {t('Ouvrir dans Google Maps')}
      <ExternalLink className="w-3 h-3" />
    </a>
  )
}

/** Why Google search is unavailable, in words a user can act on. */
function failureReason(e: unknown) {
  const msg = String((e as Error)?.message ?? e)
  if (/api key|apikey|InvalidKey|RefererNotAllowed|not authorized|ApiNotActivated|billing/i.test(msg) || rejected) return t('la clé Google Maps est refusée')
  return t('Google Maps ne répond pas')
}

export function AddressPicker({ current, onPick, disabled }: { current: string; onPick: (a: PickedAddress) => void; disabled?: boolean }) {
  // off: no key (manual entry, nothing shown); failed: key set but Google unavailable (manual entry, with a notice).
  const [state, setState] = useState<'off' | 'loading' | 'ready' | 'failed'>(GOOGLE_MAPS_KEY ? 'loading' : 'off')
  const [reason, setReason] = useState('')
  const [text, setText] = useState('')
  const [results, setResults] = useState<{ label: string; s: Suggestion }[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null)
  const places = useRef<PlacesLib | null>(null)
  const token = useRef<object | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const mapEl = useRef<HTMLDivElement>(null)
  const map = useRef<{ map: InstanceType<MapsLib['Map']>; marker: InstanceType<MarkerLib['Marker']> } | null>(null)

  // Load Google; any failure (no key, network, key rejected) falls back to typing the address by hand.
  useEffect(() => {
    if (!GOOGLE_MAPS_KEY) return
    let live = true
    const off = (e?: unknown) => {
      if (!live) return
      console.warn('Google Maps address search unavailable', e)
      setReason(failureReason(e))
      setState('failed')
    }
    rejectListeners.add(off)
    loadGoogle()
      .then((g) => g.maps.importLibrary('places'))
      .then((lib) => {
        if (!live) return
        places.current = lib as PlacesLib
        if (rejected) off()
        else setState('ready')
      })
      .catch(off)
    return () => {
      live = false
      rejectListeners.delete(off)
    }
  }, [])

  // Suggestions while typing (debounced; one session token per search, as Google bills autocomplete sessions).
  useEffect(() => {
    const q = text.trim()
    if (state !== 'ready' || q.length < 3 || !places.current) return
    let live = true
    const timer = window.setTimeout(() => {
      const lib = places.current!
      token.current ??= new lib.AutocompleteSessionToken()
      setBusy(true)
      lib.AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: q, sessionToken: token.current, includedRegionCodes: ['ca'], locationBias: BIAS, language: getLang() === 'en' ? 'en' : 'fr' })
        .then(({ suggestions }) => {
          if (!live) return
          setResults(suggestions.filter((s) => s.placePrediction).slice(0, 6).map((s) => ({ label: s.placePrediction!.text.text, s })))
          setActive(0)
          setOpen(true)
        })
        .catch((e) => {
          if (!live) return
          console.warn('Google Maps address search failed', e)
          setReason(failureReason(e))
          setOpen(false)
          setState('failed')
        })
        .finally(() => live && setBusy(false))
    }, 250)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [text, state])

  // The saved address on the map: geocoded through the same search, once per address.
  useEffect(() => {
    const q = current.trim()
    if (state !== 'ready' || q.length < 6 || !places.current) return
    let live = true
    const lib = places.current
    lib.AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: q, includedRegionCodes: ['ca'], locationBias: BIAS })
      .then(async ({ suggestions }) => {
        const p = suggestions.find((s) => s.placePrediction)?.placePrediction?.toPlace()
        if (!p) return
        await p.fetchFields({ fields: ['location'] })
        if (live && p.location) setPoint({ lat: p.location.lat(), lng: p.location.lng() })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [current, state])

  // Draw / move the map and its marker.
  useEffect(() => {
    if (state !== 'ready' || !point || !mapEl.current) return
    const g = (window as Win).google
    if (!g) return
    let live = true
    void Promise.all([g.maps.importLibrary('maps'), g.maps.importLibrary('marker')]).then(([m, k]) => {
      if (!live || !mapEl.current) return
      if (!map.current) {
        const mm = new (m as MapsLib).Map(mapEl.current, { center: point, zoom: 17, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', clickableIcons: false })
        map.current = { map: mm, marker: new (k as MarkerLib).Marker({ position: point, map: mm }) }
      } else {
        map.current.map.setCenter(point)
        map.current.marker.setPosition(point)
      }
    })
    return () => {
      live = false
    }
  }, [point, state])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const pick = async (r: { label: string; s: Suggestion }) => {
    setOpen(false)
    setBusy(true)
    try {
      const place = r.s.placePrediction!.toPlace()
      await place.fetchFields({ fields: ['addressComponents', 'location', 'formattedAddress'] })
      const a = toPicked(place, r.label)
      onPick(a)
      if (a.lat || a.lon) setPoint({ lat: a.lat, lng: a.lon })
      setText('')
      setResults([])
    } catch (e) {
      console.warn('Google Maps place details failed', e)
      setReason(failureReason(e))
      setState('failed')
    } finally {
      token.current = null // the session ends with the pick
      setBusy(false)
    }
  }

  // No key: manual entry, nothing to show.
  if (state === 'off') return null
  // Key set but Google unavailable: say so; the fields below are typed by hand.
  if (state === 'failed')
    return (
      <p role="status" className="flex items-start gap-2 rounded-lg bg-tone-warn-soft text-tone-warn-ink text-xs px-3 py-2">
        <CircleAlert className="w-4 h-4 shrink-0 mt-px" />
        <span>{t('Recherche d’adresse indisponible ({reason}) : entrez l’adresse dans les champs ci-dessous.', { reason })}</span>
      </p>
    )

  return (
    <div className="space-y-3">
      <div ref={root} className="relative">
        {/* Icon and spinner are centred on the input (not on the hint line under it). */}
        <div className="relative">
        <Search className="w-4 h-4 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          className="form-input pl-9 pr-9"
          value={text}
          disabled={disabled || state !== 'ready'}
          onChange={(e) => {
            setText(e.target.value)
            if (e.target.value.trim().length < 3) {
              setResults([])
              setOpen(false)
            }
          }}
          onFocus={() => results.length > 0 && setOpen(true)}
          onKeyDown={(e) => {
            if (!open || !results.length) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => (i + 1) % results.length)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => (i - 1 + results.length) % results.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              void pick(results[active])
            } else if (e.key === 'Escape') setOpen(false)
          }}
          placeholder={state === 'loading' ? t('Chargement de Google Maps…') : t('Rechercher une adresse (ex. 1245 rue des Érables, Québec)')}
          aria-label={t('Rechercher une adresse')}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
        />
        {(busy || state === 'loading') && <LoaderCircle className="w-4 h-4 text-ink-mute absolute right-3 top-1/2 -translate-y-1/2 animate-spin" />}
        </div>
        {open && (
          <ul role="listbox" className="absolute z-40 left-0 right-0 mt-1 bg-white rounded-lg border border-hairline shadow-xl py-1 menu-in max-h-72 overflow-y-auto">
            {results.length === 0 ? (
              <li className="px-3 py-2.5 text-sm text-ink-mute">{t('Aucune adresse trouvée.')}</li>
            ) : (
              results.map((r, i) => (
                <li key={r.s.placePrediction!.placeId} role="option" aria-selected={i === active}>
                  <button type="button" onMouseEnter={() => setActive(i)} onClick={() => void pick(r)} className={cn('w-full text-left px-3 py-2 text-sm flex items-start gap-2', i === active && 'bg-sand')}>
                    <MapPin className="w-4 h-4 mt-0.5 text-ink-mute shrink-0" />
                    <span className="min-w-0">{r.label}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
        <p className="text-2xs text-ink-mute mt-1">{t('Choisir une suggestion remplit les champs ci-dessous; ils restent modifiables à la main.')}</p>
      </div>
      {point && (
        <div className="rounded-lg overflow-hidden border border-hairline">
          <div ref={mapEl} className="w-full h-52" role="img" aria-label={t('Carte de l’adresse des travaux')} />
        </div>
      )}
    </div>
  )
}
