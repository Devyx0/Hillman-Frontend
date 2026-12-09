/**
 * Backend connection settings, read from Vite env variables at build time:
 *
 *   VITE_API_URL                   Hillman Centrale API (e.g. http://localhost:3000)
 *   VITE_SUPABASE_URL              Supabase project URL (sign-in)
 *   VITE_SUPABASE_PUBLISHABLE_KEY  Supabase publishable key (public by design)
 *   VITE_GOOGLE_MAPS_API_KEY       Optional. Google Maps browser key (Maps JavaScript API + Places API (New)) for the
 *                                  address search and map on quotes; without it addresses are typed by hand.
 *
 * When all three are set the app runs against the backend ("API mode"). When any is missing it keeps the
 * in-memory demo data (mock mode), so the static demo build keeps working.
 */
const env = (import.meta.env ?? {}) as Record<string, string | undefined>
const clean = (v: string | undefined) => (v ?? '').trim().replace(/\/+$/, '')

/** Same-origin path the dev server forwards to the API (vite.config.ts `server.proxy`). */
export const API_PROXY_PATH = '/api'
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/
const configured = clean(env.VITE_API_URL)
/**
 * Opened from another address than this machine (e.g. an ngrok tunnel to the dev server), a `localhost` API is out of
 * the visitor's reach: the app then calls it through the dev server itself (<page origin>/api, proxied to the API).
 */
const throughProxy = (() => {
  if (!configured || typeof location === 'undefined' || LOCAL.test(location.hostname)) return false
  try {
    return LOCAL.test(new URL(configured).hostname)
  } catch {
    return false
  }
})()

export const API_URL = throughProxy ? `${location.origin}${API_PROXY_PATH}` : configured
export const SUPABASE_URL = clean(env.VITE_SUPABASE_URL)
export const SUPABASE_KEY = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()

/** True when the app talks to the backend instead of the demo data. */
export const API_MODE = !!(API_URL && SUPABASE_URL && SUPABASE_KEY)

/** Google Maps browser key (address search and map). Empty: addresses are entered by hand. */
export const GOOGLE_MAPS_KEY = (env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim()
