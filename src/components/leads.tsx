import { leadStage } from '../data/leads'
import { LEAD_STAGE_KEYS, leadStageKey, styleColor, styleLabel } from '../data/status-style'
import type { Lead } from '../data/mock'
import { Badge } from './ui'

/** Stage pill for a lead (mockup: `Td`). */
export function LeadStageBadge({ lead }: { lead: Lead }) {
  const key = leadStageKey(leadStage(lead))
  return (
    <Badge tone={LEAD_STAGE_KEYS.find((s) => s.key === key)?.tone} color={styleColor('lead', key)} dot>
      {styleLabel('lead', key)}
    </Badge>
  )
}
