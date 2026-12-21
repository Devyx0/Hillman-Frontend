import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { LoaderCircle, LogIn } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { ACCOUNTS, DEMO_PASSWORD, ROLE_LABELS } from '../../auth/permissions'
import { signIn } from '../../auth/session'
import { Loading, Notice } from '../../components/states'
import { Avatar, Badge, Field } from '../../components/ui'
import { COMPANIES, repById, ALL_COMPANIES } from '../../data/mock'
import { useStore } from '../../data/store'
import { t } from '../../i18n'
import { cn } from '../../lib/utils'
import { AuthShell, PasswordInput } from './AuthShell'
import { API_MODE } from '../../api/config'
import { signInWithGoogle, takeOAuthError } from '../../api/auth'

/** Google's "G" mark, as its sign-in button guidelines ask. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="w-4 h-4" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** `/connexion` — sign-in. Returns the user to the page they were heading to. */
export default function Login() {
  useStore()
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from
  const target = from && !from.startsWith('/connexion') ? from : '/'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // A failed Google sign-in comes back here with its message.
  const [error, setError] = useState<string | null>(() => {
    const m = API_MODE ? takeOAuthError() : null
    return m ? t(m) : null
  })
  const [google, setGoogle] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [busy, setBusy] = useState(false)

  if (auth.user && !busy) return <Navigate to={target} replace />
  if (API_MODE && auth.status === 'loading' && !busy) return <Loading className="min-h-dvh" />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: typeof fieldErrors = {}
    if (!email.trim()) errs.email = t('Entrez votre courriel.')
    else if (!EMAIL_RE.test(email.trim())) errs.email = t("Ce courriel n'est pas valide.")
    if (!password) errs.password = t('Entrez votre mot de passe.')
    setFieldErrors(errs)
    setError(null)
    if (errs.email || errs.password) return
    setBusy(true)
    try {
      await signIn(email, password, auth)
      navigate(target, { replace: true })
    } catch (err) {
      setError(t((err as Error).message || 'Courriel ou mot de passe incorrect.'))
      setBusy(false)
    }
  }

  const withGoogle = async () => {
    setError(null)
    setFieldErrors({})
    setGoogle(true)
    try {
      await signInWithGoogle(target)
    } catch (err) {
      setError(t((err as Error).message))
      setGoogle(false)
    }
  }

  const fill = (accEmail: string) => {
    setEmail(accEmail)
    setPassword(DEMO_PASSWORD)
    setError(null)
    setFieldErrors({})
  }

  const demo = (
    <div className="card p-4">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <p className="label-caps">{t('Comptes de démonstration')}</p>
        <p className="text-2xs text-ink-mute">
          {t('Mot de passe :')} <code className="font-mono text-ink-secondary">{DEMO_PASSWORD}</code>
        </p>
      </div>
      <ul className="mt-2 space-y-0.5">
        {ACCOUNTS.map((a) => {
          const rep = repById(a.repId)
          return (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => fill(a.email)}
                className={cn('w-full flex items-center gap-3 px-2 py-2 rounded-md text-left transition-colors hover:bg-sand', email === a.email && 'bg-primary-wash')}
              >
                <Avatar name={a.name} size="md" color={rep?.color} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink truncate">{a.name}</span>
                  <span className="block text-2xs text-ink-mute truncate">
                    {t(ROLE_LABELS[a.role])} · {COMPANIES.every((c) => a.companies.includes(c.id)) ? t('Toutes les compagnies') : a.companies.map((c) => ALL_COMPANIES.find((x) => x.id === c)!.short).map((s) => t(s)).join(', ')}
                  </span>
                </span>
                {a.status === 'invite' && <Badge tone="warn">{t('Invité')}</Badge>}
                {a.status === 'desactive' && <Badge tone="neutral">{t('Désactivé')}</Badge>}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="text-2xs text-ink-faint px-1 mt-2">{t('Cliquez sur un compte pour remplir le formulaire. Maquette seulement.')}</p>
    </div>
  )

  // With the backend there are no demo accounts; a session that was refused on load explains why here.
  const shownError = error ?? (API_MODE && auth.error ? auth.error : null)
  return (
    <AuthShell title={t('Connexion')} subtitle={t('Connectez-vous à Hillman Centrale.')} aside={API_MODE ? undefined : demo}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {shownError && (
          <Notice tone="critical">
            <span role="alert">{shownError}</span>
          </Notice>
        )}
        <Field label={t('Courriel')}>
          <input
            type="email"
            inputMode="email"
            autoComplete="username"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!fieldErrors.email || undefined}
            className="form-input"
            placeholder={t('vous@groupehillman.com')}
          />
          {fieldErrors.email && <span className="text-xs text-tone-critical">{fieldErrors.email}</span>}
        </Field>
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="login-password" className="label-caps">
              {t('Mot de passe')}
            </label>
            <Link to="/mot-de-passe" state={{ email }} className="text-xs font-semibold text-primary-press hover:underline">
              {t('Mot de passe oublié?')}
            </Link>
          </div>
          <PasswordInput id="login-password" value={password} onChange={setPassword} invalid={!!fieldErrors.password} />
          {fieldErrors.password && <span className="text-xs text-tone-critical">{fieldErrors.password}</span>}
        </div>
        <button type="submit" className="btn btn-md btn-primary w-full" disabled={busy || google}>
          {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
          {busy ? t('Connexion…') : t('Se connecter')}
        </button>
      </form>
      {API_MODE && (
        <>
          <div className="flex items-center gap-3 my-4" aria-hidden="true">
            <span className="h-px flex-1 bg-line" />
            <span className="text-2xs uppercase tracking-wide text-ink-faint">{t('ou')}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          <button type="button" onClick={withGoogle} className="btn btn-md btn-secondary w-full" disabled={busy || google}>
            {google ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <GoogleMark />}
            {google ? t('Redirection vers Google…') : t('Continuer avec Google')}
          </button>
        </>
      )}
    </AuthShell>
  )
}
