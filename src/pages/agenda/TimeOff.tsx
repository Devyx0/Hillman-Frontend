/**
 * Agenda → Absences (sidebar sub-item of the Calendar): the reps' time off from this week to three months ahead,
 * the same list and form as the Calendar used to show under the grid.
 */
import { useEffect, useState } from 'react'
import { Page, PageHeader } from '../../components/ui'
import { Loading } from '../../components/states'
import { inScope, useApp } from '../../context/AppContext'
import { useAuth } from '../../auth/AuthContext'
import { API_MODE } from '../../api/config'
import { errorMessage } from '../../api/http'
import { ensureAgenda } from '../../data/agenda-api'
import type { Absence } from '../../data/calendar'
import { toast } from '../../lib/toast'
import { t } from '../../i18n'
import { TODAY_INDEX, agendaReps } from './calendar'
import { AbsenceDrawer, AbsencesPanel } from './jobs'

const FROM = Math.floor(TODAY_INDEX / 7) * 7
const TO = FROM + 7 * 13 - 1

export default function TimeOff() {
  const { scope } = useApp()
  const { user, can } = useAuth()
  const [absence, setAbsence] = useState<Absence | 'new' | null>(null)
  const [loading, setLoading] = useState(API_MODE)
  // Same reps as the Calendar: all of the scope's reps, or only my own.
  const reps = can('calendar.allReps') ? agendaReps().filter((r) => r.company === 'all' || inScope(scope, r.company)) : agendaReps().filter((r) => r.id === user?.repId)

  useEffect(() => {
    if (!API_MODE) return
    let live = true
    ensureAgenda(FROM, TO)
      .catch((e) => live && toast(errorMessage(e)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [])

  return (
    <Page>
      <PageHeader
        title={t('Absences')}
        subtitle={t('Congés et absences des représentants, de cette semaine aux trois prochains mois.')}
      />
      {loading ? <Loading /> : <AbsencesPanel from={FROM} to={TO} repIds={reps.map((r) => r.id)} onOpen={setAbsence} onAdd={() => setAbsence('new')} />}
      <AbsenceDrawer editing={absence} onClose={() => setAbsence(null)} />
    </Page>
  )
}
