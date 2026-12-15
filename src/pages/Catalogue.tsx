import { useEffect, useState, type ReactNode } from 'react'
import * as api from '../api/endpoints'
import { errorMessage } from '../api/http'
import type { ApiCatalogue, Uuid } from '../api/types'
import { companyById, type CompanyId } from '../data/mock'
import { useSearchParams } from 'react-router-dom'
import { Download, LayoutTemplate, ListChecks, Lock, Package, SearchCheck, ShieldCheck, ShieldPlus } from 'lucide-react'
import { Page, PageHeader, Tabs } from '../components/ui'
import { Select } from '../components/filters'
import { ErrorState, Loading, NoAccess, Notice } from '../components/states'
import { useAuth } from '../auth/AuthContext'
import { request } from '../data/store'
import { toast } from '../lib/toast'
import { cn } from '../lib/utils'
import { t } from '../i18n'
import { CatalogueEditContext, CostItemsTab, ExpertisesTab, TemplatesTab, WarrantiesTab, WorkLinesTab } from './catalogue/CatalogueTabs'
import { ApiCatalogueTabs } from './catalogue/api/ApiCatalogueTabs'
import { API_MODE } from '../api/config'
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsSection, type SettingsSectionId } from './catalogue/SettingsTabs'

type CatalogueTab = 'travaux' | 'expertises' | 'items' | 'protection' | 'modeles' | 'garanties'
// « Plans de protection » (add-ons offered on quotes) has an API only: not in the demo catalogue.
const CATALOGUE_TABS: CatalogueTab[] = ['travaux', 'expertises', 'items', ...(API_MODE ? (['protection'] as const) : []), 'modeles', 'garanties']

/** Simulated fetch on mount so every screen has a loading and an error state (`&erreur=1` forces the error). */
function Loader({ children, fail }: { children: ReactNode; fail: boolean }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    request(null, { ms: 250, fail: fail && attempt === 0 })
      .then(() => live && setState('ready'))
      .catch(() => live && setState('error'))
    return () => {
      live = false
    }
  }, [fail, attempt])
  if (state === 'loading') return <Loading />
  if (state === 'error')
    return (
      <div className="card">
        <ErrorState
          onRetry={() => {
            setState('loading')
            setAttempt((a) => a + 1)
          }}
        />
      </div>
    )
  return <>{children}</>
}

/** API mode: CSV of the company's cost items (GET /companies/:id/catalogue, deactivated rows included). */
async function exportCatalogueCsv(company: { slug: CompanyId; uuid: Uuid }) {
  let cat: ApiCatalogue
  try {
    cat = await api.getCatalogue(company.uuid, true)
  } catch (e) {
    return toast(errorMessage(e))
  }
  const rows = cat.cost_general_categories.flatMap((g) => g.categories.flatMap((c) => c.items.map((i) => ({ g, c, i }))))
  // Cost and target margin come back for admin / coordination only.
  const withCosts = rows.some(({ i }) => 'cost_price' in i)
  const head = [t('Catégorie générale'), t('Catégorie'), t('Description'), t('Unité'), ...(withCosts ? [t('Coûtant'), t('Marge cible (%)')] : []), t('Prix de vente'), t('Actif')]
  const cell = (v: string | number | null | undefined) => {
    const s = String(v ?? '')
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = rows.map(({ g, c, i }) =>
    [g.name, c.name, i.name, i.unit, ...(withCosts ? [i.cost_price, c.target_margin_pct] : []), i.sell_price, g.is_active && c.is_active && i.is_active ? t('Oui') : t('Non')].map(cell).join(','),
  )
  const blob = new Blob(['\ufeff' + [head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `catalogue-${company.slug}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast(t('Catalogue exporté · {company} · {n} items', { company: companyById(company.slug).name, n: rows.length }))
}

/** Mockup: `r5`. */
function CatalogueView() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const fromUrl = params.get('onglet') as CatalogueTab | null
  const tab: CatalogueTab = fromUrl && CATALOGUE_TABS.includes(fromUrl) ? fromUrl : 'travaux'
  const setTab = (v: CatalogueTab) =>
    setParams(
      (p) => {
        p.set('onglet', v)
        return p
      },
      { replace: true },
    )
  const canEdit = can('catalogue.edit')
  const [apiCompany, setApiCompany] = useState<{ slug: CompanyId; uuid: Uuid }>()
  const [exporting, setExporting] = useState(false)
  const exportCatalogue = async () => {
    if (!API_MODE) return toast(t('Catalogue exporté (Excel)'))
    if (!apiCompany || exporting) return
    setExporting(true)
    await exportCatalogueCsv(apiCompany)
    setExporting(false)
  }
  return (
    <Page>
      <PageHeader
        title={t('Catalogue')}
        actions={
          <button className="btn btn-sm btn-secondary" disabled={API_MODE && (!apiCompany || exporting)} onClick={() => void exportCatalogue()}>
            <Download className="w-4 h-4" />
            {t('Exporter')}
          </button>
        }
      />
      <Tabs<CatalogueTab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'travaux', label: t('Travaux'), icon: ListChecks },
          { value: 'expertises', label: t('Expertises'), icon: SearchCheck },
          { value: 'items', label: t('Items coûtants'), icon: Package },
          ...(API_MODE ? [{ value: 'protection' as const, label: t('Plans de protection'), icon: ShieldPlus }] : []),
          { value: 'modeles', label: t('Modèles'), icon: LayoutTemplate },
          { value: 'garanties', label: t('Garanties'), icon: ShieldCheck },
        ]}
      />
      {!canEdit && (
        <Notice tone="info">
          <Lock className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
          {t('Lecture seule : consultez le catalogue pour choisir les items de vos soumissions.')}
        </Notice>
      )}
      <CatalogueEditContext.Provider value={canEdit}>
        {API_MODE ? (
          // The API tabs load the company's catalogue themselves (loading and error states included).
          <ApiCatalogueTabs tab={tab} onCompany={setApiCompany} />
        ) : (
          <Loader key={tab} fail={params.get('erreur') === '1'}>
            {tab === 'travaux' && <WorkLinesTab />}
            {tab === 'expertises' && <ExpertisesTab />}
            {tab === 'items' && <CostItemsTab />}
            {tab === 'modeles' && <TemplatesTab />}
            {tab === 'garanties' && <WarrantiesTab />}
          </Loader>
        )}
      </CatalogueEditContext.Provider>
    </Page>
  )
}

/** Mockup: `o5`. Sections: vertical sub-nav on desktop, a select on mobile. */
function SettingsView() {
  const { can, user } = useAuth()
  const [params, setParams] = useSearchParams()
  const allowed = (s: SettingsSection) => s.allowed(can, user)
  const requested = params.get('section') as SettingsSectionId | null
  const current = SETTINGS_SECTIONS.find((s) => s.id === requested) ?? SETTINGS_SECTIONS.find(allowed) ?? SETTINGS_SECTIONS[0]
  const go = (id: SettingsSectionId) =>
    setParams((p) => {
      p.set('section', id)
      return p
    })
  const Section = current.component

  return (
    <Page>
      <PageHeader title={t('Paramètres')} subtitle={t(current.hint)} />
      <div className="grid lg:grid-cols-[230px_minmax(0,1fr)] gap-6 items-start">
        <div className="lg:hidden">
          <Select<SettingsSectionId> value={current.id} onChange={go} className="w-full" options={SETTINGS_SECTIONS.map((s) => ({ value: s.id, label: t(s.label) + (allowed(s) ? '' : ` · ${t('accès restreint')}`) }))} />
        </div>
        <nav className="hidden lg:block bg-white rounded-xl shadow-card p-2 sticky top-20" aria-label={t('Sections des paramètres')}>
          {SETTINGS_GROUPS.map((g) => (
            <div key={g} className="mb-1 last:mb-0">
              <p className="label-caps px-3 pt-2 pb-1">{t(g)}</p>
              {SETTINGS_SECTIONS.filter((s) => s.group === g).map((s) => (
                <button
                  key={s.id}
                  onClick={() => go(s.id)}
                  aria-current={current.id === s.id ? 'page' : undefined}
                  className={cn('w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm text-left', current.id === s.id ? 'bg-primary-wash text-primary-press font-semibold' : 'text-ink-mute hover:bg-sand hover:text-ink', !allowed(s) && 'opacity-60')}
                >
                  <s.icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 truncate">{t(s.label)}</span>
                  {!allowed(s) && <Lock className="w-3 h-3 shrink-0" />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          <h2 className="text-lg font-semibold text-ink flex items-center gap-2">
            <current.icon className="w-5 h-5 text-ink-mute" />
            {t(current.label)}
          </h2>
          {allowed(current) ? (
            <Loader key={current.id} fail={params.get('erreur') === '1'}>
              <Section />
            </Loader>
          ) : (
            <div className="card">
              <NoAccess />
            </div>
          )}
        </div>
      </div>
    </Page>
  )
}

/** `/catalogue` — also renders Paramètres when `?tab=parametres` (mockup: `i5`). `&section=<id>` opens a settings section. */
export default function Catalogue() {
  const [params] = useSearchParams()
  return params.get('tab') === 'parametres' ? <SettingsView key="s" /> : <CatalogueView key="c" />
}
