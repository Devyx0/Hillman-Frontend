import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAccess } from '../../auth/access'
import { useAuth } from '../../auth/AuthContext'
import { inScope, useApp } from '../../context/AppContext'
import { agendaReps } from '../../pages/agenda/calendar'
import { AppointmentForm, prefillFromQuote } from '../../pages/agenda/drawers'
import { quoteById } from '../../data/store'
import { leadById } from '../../data/leads'
import { onCreate, type CreateKind, type CreatePrefill } from '../../lib/create'
import { t } from '../../i18n'
import { Drawer } from '../ui'
import ClientForm from './ClientForm'
import LeadForm from './LeadForm'
import { leadClientPrefill } from './prefill'
import QuoteFlow from './QuoteFlow'

/** Mounted once in the layout; renders the create flow requested through `openCreate()`. */
export default function CreateHost() {
  const navigate = useNavigate()
  const access = useAccess()
  const { user, can } = useAuth()
  const { scope } = useApp()
  const [state, setState] = useState<{ kind: CreateKind; prefill: CreatePrefill; key: number } | null>(null)
  useEffect(() => {
    onCreate((kind, prefill) => setState({ kind, prefill, key: Date.now() }))
    return () => onCreate(null)
  }, [])
  const close = useCallback(() => setState(null), [])

  // Any navigation (link, back button, a flow finishing) closes the drawer so it never sits over another page.
  const location = useLocation()
  const route = location.pathname + location.search
  const [lastRoute, setLastRoute] = useState(route)
  if (route !== lastRoute) {
    setLastRoute(route)
    if (state) setState(null)
  }

  const title = state?.kind === 'quote' ? t('Nouvelle soumission') : state?.kind === 'client' ? t('Nouveau client') : t('Nouveau lead')

  // The booking form is its own drawer (the same one as on the Calendar), opened over the current page.
  if (state?.kind === 'appointment') {
    // Same reps as the Calendar: all of the scope's reps, or only my own column.
    const allReps = can('calendar.allReps')
    const reps = allReps ? agendaReps().filter((r) => r.company === 'all' || inScope(scope, r.company)) : agendaReps().filter((r) => r.id === user?.repId)
    // From a quote the user may open (a client's open quote): prefilled like the Calendar's « ?nouveau=<quote> ».
    const q = state.prefill.quoteId ? quoteById(state.prefill.quoteId) : undefined
    const prefill = q && access.quote(q) ? prefillFromQuote(q, allReps || q.repId === user?.repId ? q.repId : (user?.repId ?? q.repId)) : null
    return (
      <AppointmentForm
        key={state.key}
        open
        prefill={prefill}
        reps={reps}
        onClose={close}
        onSaved={(a) => navigate(`/agenda?jour=${a.day}`)}
      />
    )
  }
  return (
    <Drawer open={!!state} onClose={close} title={title}>
      {state?.kind === 'quote' && <QuoteFlow key={state.key} prefill={state.prefill} onClose={close} />}
      {state?.kind === 'client' && (
        <ClientForm
          key={state.key}
          prefill={state.prefill.leadId ? leadClientPrefill(leadById(state.prefill.leadId), state.prefill) : state.prefill}
          // A client the rep doesn't work with yet: start a quote for them instead of opening a record they can't see.
          existingLabel={(c) => (access.client(c) ? t('Ouvrir la fiche existante') : t('Créer une soumission pour ce client'))}
          onUseExisting={(c) => {
            if (access.client(c)) {
              close()
              navigate(`/clients/${c.id}`)
            } else setState({ kind: 'quote', prefill: { clientId: c.id }, key: Date.now() })
          }}
          onCreated={(c) => {
            close()
            navigate(`/clients/${c.id}`)
          }}
          onCancel={close}
        />
      )}
      {state?.kind === 'lead' && (
        <LeadForm
          key={state.key}
          prefill={state.prefill}
          onCreated={(l) => {
            close()
            navigate(`/leads/${l.id}`)
          }}
          onCancel={close}
        />
      )}
    </Drawer>
  )
}
