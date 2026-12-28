import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/leave-guard'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'
import { API_MODE } from './api/config'
import { consumeAuthRedirect, consumeOAuthRedirect } from './api/auth'

// Password-reset and invitation e-mails come back with the session in the URL fragment: take it before the
// hash router reads the URL.
if (API_MODE) consumeAuthRedirect()

// A lazy page chunk that fails to load (redeploy changed the file names, or a stale dev server)
// reloads the page once to pick up the current build; the sessionStorage guard prevents a loop.
window.addEventListener('vite:preloadError', (event) => {
  if (ErrorBoundary.reloadOnce()) event.preventDefault()
})
window.addEventListener('unhandledrejection', (event) => {
  if (ErrorBoundary.isChunkError(event.reason)) ErrorBoundary.reloadOnce()
})
ErrorBoundary.armReloadGuardReset()

// Back from Google sign-in (`?code=…`): the session is exchanged before the app reads it.
void (API_MODE ? consumeOAuthRedirect() : Promise.resolve()).finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  ),
)
