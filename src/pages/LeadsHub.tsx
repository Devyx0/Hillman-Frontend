/**
 * The Leads tab: the pipeline (kanban, the default) or the leads list, switched by « Kanban / Liste ».
 * The choice is in the address (?vue=liste) and remembered on this device.
 */
import { useSearchParams } from 'react-router-dom'
import { Columns3, List } from 'lucide-react'
import { Tabs } from '../components/ui'
import { t } from '../i18n'
import Leads from './Leads'
import Pipeline from './Pipeline'

export type LeadsView = 'kanban' | 'liste'
const KEY = 'leads-view'

function remembered(): LeadsView {
  try {
    return localStorage.getItem(KEY) === 'liste' ? 'liste' : 'kanban'
  } catch {
    return 'kanban'
  }
}

export default function LeadsHub() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('vue')
  const view: LeadsView = asked === 'liste' || asked === 'kanban' ? asked : remembered()
  const setView = (v: LeadsView) => {
    try {
      localStorage.setItem(KEY, v)
    } catch {
      /* storage unavailable */
    }
    params.set('vue', v)
    setParams(params, { replace: true })
  }
  const toggle = (
    <Tabs<LeadsView>
      value={view}
      onChange={setView}
      tabs={[
        { value: 'kanban', label: t('Kanban'), icon: Columns3 },
        { value: 'liste', label: t('Liste'), icon: List },
      ]}
    />
  )
  return view === 'liste' ? <Leads viewSwitch={toggle} /> : <Pipeline viewSwitch={toggle} />
}
