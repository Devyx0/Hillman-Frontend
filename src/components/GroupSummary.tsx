/**
 * Vue Groupe (GET /group/summary, admin only): quote counts and tax-included amounts per company and for the
 * group, over a period of quote dates.
 */
import { useEffect, useState } from 'react'
import { Building2 } from 'lucide-react'
import { groupSummary } from '../api/endpoints'
import { errorMessage } from '../api/http'
import { toNum } from '../api/mappers'
import type { ApiGroupSummary, GroupBucket } from '../api/types'
import { TODAY, isHiddenCompany } from '../data/mock'
import { t } from '../i18n'
import { cn, moneyShort, num, pct } from '../lib/utils'
import { ErrorState, SkeletonRows } from './states'
import { Card, CompanyBadge } from './ui'
import { Dropdown } from './dropdown'

type Period = '30' | '90' | 'year' | 'all'

function fromDate(p: Period): string | undefined {
  if (p === 'all') return undefined
  if (p === 'year') return `${TODAY.slice(0, 4)}-01-01`
  const d = new Date(TODAY + 'T12:00')
  d.setDate(d.getDate() - Number(p))
  return d.toISOString().slice(0, 10)
}

function Row({ label, b, strong }: { label: React.ReactNode; b: GroupBucket; strong?: boolean }) {
  return (
    <tr className={cn(strong && 'bg-sand/60 font-semibold')}>
      <td className="td">{label}</td>
      <td className="td text-right tnum">{num(b.quotes_count)}</td>
      <td className="td text-right tnum">{moneyShort(toNum(b.total_amount))}</td>
      <td className="td text-right tnum">
        {num(b.open_count)} · {moneyShort(toNum(b.open_amount))}
      </td>
      <td className="td text-right tnum">
        {num(b.won_count)} · {moneyShort(toNum(b.won_amount))}
      </td>
      <td className="td text-right tnum">{num(b.refused_count)}</td>
      <td className="td text-right tnum">{signRate(b) === null ? '—' : pct(signRate(b)!, 1)}</td>
    </tr>
  )
}

type Bucket = ApiGroupSummary['group']
/**
 * QA #70: one close rate in the app, the Quotes page's: signed (signed, paid, completed) ÷ quotes of the period. The
 * server's win_rate_pct (won ÷ decided) is not shown, so the two screens agree for the same company and period.
 */
const signRate = (b: GroupBucket) => (b.quotes_count ? Math.round((b.won_count / b.quotes_count) * 1000) / 10 : null)
const cents = (s: string) => Math.round(Number(s) * 100)
const amount = (c: number) => (c / 100).toFixed(2)

/** Without the hidden companies: their rows dropped and the group total summed again from the rows left (as the API does). */
function withoutHidden(d: ApiGroupSummary): ApiGroupSummary {
  const companies = d.companies.filter((c) => !isHiddenCompany(c.slug))
  if (companies.length === d.companies.length) return d
  const sum = (k: 'quotes_count' | 'open_count' | 'won_count' | 'refused_count') => companies.reduce((n, c) => n + c[k], 0)
  const money = (k: 'total_amount' | 'open_amount' | 'won_amount' | 'refused_amount') => amount(companies.reduce((n, c) => n + cents(c[k]), 0))
  const byStatus = new Map<Bucket['by_status'][number]['status'], { count: number; cents: number }>()
  for (const c of companies)
    for (const s of c.by_status) {
      const cur = byStatus.get(s.status) ?? { count: 0, cents: 0 }
      byStatus.set(s.status, { count: cur.count + s.count, cents: cur.cents + cents(s.amount) })
    }
  const won = sum('won_count')
  const decided = won + sum('refused_count')
  const group: Bucket = {
    quotes_count: sum('quotes_count'),
    total_amount: money('total_amount'),
    open_count: sum('open_count'),
    open_amount: money('open_amount'),
    won_count: won,
    won_amount: money('won_amount'),
    refused_count: sum('refused_count'),
    refused_amount: money('refused_amount'),
    win_rate_pct: decided ? Math.round((won / decided) * 1000) / 10 : null,
    by_status: [...byStatus].map(([status, v]) => ({ status, count: v.count, amount: amount(v.cents) })),
  }
  return { ...d, companies, group }
}

export function GroupSummaryCard() {
  const [period, setPeriod] = useState<Period>('year')
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; data?: ApiGroupSummary; error?: string }>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    groupSummary({ from: fromDate(period), to: TODAY }).then(
      (data) => live && setState({ status: 'ready', data: withoutHidden(data) }),
      (e) => live && setState({ status: 'error', error: errorMessage(e) }),
    )
    return () => {
      live = false
    }
  }, [period, attempt])

  const periods: { value: Period; label: string }[] = [
    { value: '30', label: t('30 jours') },
    { value: '90', label: t('90 jours') },
    { value: 'year', label: t('Cette année') },
    { value: 'all', label: t('Tout') },
  ]

  return (
    <Card
      title={t('Vue Groupe Hillman')}
      icon={Building2}
      pad={false}
      actions={
        <Dropdown className="form-input h-8 text-xs w-auto" value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label={t('Période')}>
          {periods.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Dropdown>
      }
    >
      {state.status === 'loading' && <SkeletonRows rows={4} />}
      {state.status === 'error' && <ErrorState onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {state.status === 'ready' && state.data && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm [&_td]:px-3 [&_th]:px-3">
            <thead className="border-b border-hairline">
              <tr>
                <th className="th">{t('Compagnie')}</th>
                <th className="th text-right">{t('Soumissions')}</th>
                <th className="th text-right">{t('Montant (taxes incl.)')}</th>
                <th className="th text-right">{t('Ouvertes')}</th>
                <th className="th text-right">{t('Gagnées')}</th>
                <th className="th text-right">{t('Refusées')}</th>
                {/* QA #70: what this rate measures (the Quotes page counts every quote). */}
                <th className="th text-right" title={t('Soumissions signées ÷ soumissions, pour la période choisie')}>
                  {t('Taux de signature')}
                  <span className="block normal-case font-normal tracking-normal text-2xs text-ink-faint">{t('signées ÷ soumissions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {state.data.companies.map((c) => (
                <Row key={c.company_id} label={['toit', 'sg', 'reno'].includes(c.slug) ? <CompanyBadge id={c.slug} full /> : c.name} b={c} />
              ))}
              <Row label={t('Groupe')} b={state.data.group} strong />
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
