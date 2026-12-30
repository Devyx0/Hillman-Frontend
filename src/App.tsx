import { lazy, Suspense } from 'react'
import { Toaster } from './components/Toaster'
import { HashRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { AppProvider } from './context/AppContext'
import { AuthProvider } from './auth/AuthContext'
import { RequireAuth, RequirePermission } from './auth/guards'
import { LanguageProvider } from './i18n/LanguageProvider'
import { SplashScreen } from './components/states'
import { API_MODE } from './api/config'
import Login from './pages/account/Login'
import AppLayout from './layout/AppLayout'
import Today from './pages/Today'

/** Pages load on demand so the first screen downloads only what it needs. */
const Agenda = lazy(() => import('./pages/Agenda'))
const TimeOff = lazy(() => import('./pages/agenda/TimeOff'))
const Catalogue = lazy(() => import('./pages/Catalogue'))
const ClientDetail = lazy(() => import('./pages/ClientDetail'))
const Clients = lazy(() => import('./pages/Clients'))
const Conversations = lazy(() => import('./pages/Conversations'))
const LeadDetail = lazy(() => import('./pages/LeadDetail'))
const LeadsHub = lazy(() => import('./pages/LeadsHub'))
const Portal = lazy(() => import('./pages/Portal'))
const PortalCancellation = lazy(() => import('./pages/portal/Cancellation'))
const PortalSignedCopy = lazy(() => import('./pages/portal/SignedCopy'))
const QuoteBuilder = lazy(() => import('./pages/QuoteBuilder'))
const Quotes = lazy(() => import('./pages/Quotes'))
const Profile = lazy(() => import('./pages/account/Profile'))
const Invitation = lazy(() => import('./pages/account/Invitation'))
const ResetPassword = lazy(() => import('./pages/account/ResetPassword'))

/**
 * `/catalogue` needs `catalogue.view` (read-only) or `catalogue.edit`; its Paramètres view
 * (`?tab=parametres`) needs `settings.manage`, `users.manage` or `audit.view`.
 */
function CatalogueRoute() {
  const [params] = useSearchParams()
  const settings = params.get('tab') === 'parametres'
  return (
    <RequirePermission perm={settings ? ['settings.manage', 'users.manage', 'audit.view'] : ['catalogue.view', 'catalogue.edit']}>
      <Catalogue />
    </RequirePermission>
  )
}

export default function App() {
  return (
    // AuthProvider sits outside AppProvider (the scope follows the signed-in user) and both sit
    // outside LanguageProvider, which re-mounts its children when the language changes.
    <AuthProvider>
      <AppProvider>
      <LanguageProvider>
      <HashRouter>
        <Suspense fallback={<SplashScreen />}>
        <Routes>
          {/* Client-facing portal (no app chrome) */}
          {/* The client's link (no sign-in): the API sends <PUBLIC_API_URL>/portal/<token>, which redirects here. */}
          <Route path="/portail/c/:token" element={<Portal />} />
          <Route path="/portail/c/:token/copie-signee" element={<PortalSignedCopy />} />
          <Route path="/portail/c/:token/annulation" element={<PortalCancellation />} />
          <Route path="/portail/:no" element={<Portal />} />
          <Route path="/portail/:no/copie-signee" element={<PortalSignedCopy />} />
          <Route path="/portail/:no/annulation" element={<PortalCancellation />} />
          {/* Account (no app chrome) */}
          <Route path="/connexion" element={<Login />} />
          {/* With the backend, invitations are Supabase e-mail links that land on « choose your password ». */}
          <Route path="/invitation/:token" element={API_MODE ? <Navigate to="/mot-de-passe?nouveau=invitation" replace /> : <Invitation />} />
          <Route path="/mot-de-passe" element={<ResetPassword />} />
          {/* Everything else needs a signed-in user */}
          <Route
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route index element={<Today />} />
            <Route path="leads" element={<LeadsHub />} />
            <Route path="leads/:id" element={<LeadDetail />} />
            <Route path="pipeline" element={<Navigate to="/leads?vue=kanban" replace />} />
            <Route path="soumissions" element={<Quotes />} />
            <Route path="soumissions/:id" element={<QuoteBuilder />} />
            <Route path="clients" element={<Clients />} />
            <Route path="clients/:id" element={<ClientDetail />} />
            <Route path="conversations" element={<Conversations />} />
            <Route path="agenda" element={<Agenda />} />
            <Route path="agenda/absences" element={<TimeOff />} />
            <Route path="catalogue" element={<CatalogueRoute />} />
            <Route path="profil" element={<Profile />} />
            <Route path="*" element={<Today />} />
          </Route>
        </Routes>
        </Suspense>
        {/* Outside Suspense: a lazy page loading must not drop a toast. */}
        <Toaster />
      </HashRouter>
      </LanguageProvider>
      </AppProvider>
    </AuthProvider>
  )
}
