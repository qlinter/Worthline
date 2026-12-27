import { tx } from './i18n'
import {
  Calculator,
  Coins,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronDown,
  ClipboardCheck,
  Database,
  FileInput,
  FolderHeart,
  History,
  LayoutDashboard,
  ListChecks,
  Plus,
  RefreshCw,
  Sparkles,
  Tags,
  TrendingUp,
  WalletCards,
} from 'lucide-react'
import { pageTitles, sections, type Page, type Section } from './pages'
import { Select, useBook } from './shared'

export const pageIcons = {
  overview: LayoutDashboard,
  payments: CalendarClock,
  accounts: WalletCards,
  special: FolderHeart,
  checklist: ClipboardCheck,
  insights: ChartNoAxesCombined,
  history: History,
  activity: ListChecks,
  ai: Sparkles,
  data: Database,
  markets: TrendingUp,
  currencies: Coins,
  rules: Calculator,
}
export const nav = sections.map((entry) => ({ ...entry, icon: pageIcons[entry.page] }))

const compactTitles: Partial<Record<Page, string>> = {
  data: '数据',
  checklist: '对账',
  insights: '资产',
  history: '历史',
  activity: '变动',
  ai: 'AI',
}

type HeaderProps = {
  section: Section
  page: Page
  navigate: (page: Page) => void
  selectedSpecial: string
  filterSpecial: (id: string) => void
}

export function PageHeader({ section, page, navigate, selectedSpecial, filterSpecial }: HeaderProps) {
  const { state, open, refresh, refreshing } = useBook()
  const { specialLinks } = state
  return (
    <>
      <div className="pageHead">
        <div className="pageTitle">
          <h1>{tx(section.label)}</h1>
        </div>
        <div
          className={
            'headActions' +
            (page === 'accounts' ? ' accountActions' : page === 'special' ? ' specialActions' : '')
          }
        >
          {page === 'special' && (specialLinks.length > 1 || selectedSpecial) && (
            <div
              className="specialFilter"
              title={specialLinks.find((s) => s.id === selectedSpecial)?.name || tx('全部专项')}
            >
              <Select
                name={tx('筛选专项')}
                values={{
                  '': tx('全部专项'),
                  ...Object.fromEntries(specialLinks.map((s) => [s.id, s.name])),
                }}
                value={selectedSpecial}
                onChange={filterSpecial}
              />
              <ChevronDown size={16} aria-hidden />
            </div>
          )}
          {page === 'accounts' && (
            <>
              <button
                className="btn importAction"
                aria-label={tx('从表格导入')}
                data-compact={tx('导入')}
                onClick={() => open({ type: 'import' })}
              >
                <FileInput size={16} /> <span>{tx('从表格导入')}</span>
              </button>
              <button
                className="btn categoryAction"
                aria-label={tx('管理分类')}
                data-compact={tx('分类管理')}
                onClick={() => open({ type: 'categories' })}
              >
                <Tags size={16} /> <span>{tx('管理分类')}</span>
              </button>
              <button className="btn primary" onClick={() => open({ type: 'position' })}>
                <Plus size={17} />
                {tx('添加账户')}
              </button>
            </>
          )}
          {page === 'payments' && (
            <button
              className="btn primary"
              disabled={state.current.scope === 'family' && !state.members.length}
              onClick={() => open({ type: 'payment' })}
            >
              <Plus size={17} />
              {tx('添加计划')}
            </button>
          )}
          {page === 'activity' && (
            <button className="btn primary" onClick={() => open({ type: 'event' })}>
              <Plus size={17} />
              {tx('记录变动')}
            </button>
          )}
          {page === 'markets' && (
            <button
              className="btn primary"
              disabled={refreshing || state.market.offline}
              onClick={() => refresh()}
            >
              <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
              {tx('立即刷新')}
            </button>
          )}
          {page === 'data' && (
            <button
              className="btn primary"
              aria-label={tx('导入表格')}
              data-compact={tx('导入')}
              onClick={() => open({ type: 'import' })}
            >
              <Plus size={16} />
              <span>{tx('导入表格')}</span>
            </button>
          )}
          {page === 'special' && (
            <button className="btn primary" onClick={() => open({ type: 'special' })}>
              <Plus size={16} /> {tx('新增专项')}
            </button>
          )}
        </div>
        <span id="layoutAnchor" />
      </div>
      {section.tabs && (
        <nav className="sectionTabs" aria-label={tx(section.label)}>
          {section.tabs.map((target) => (
            <button
              key={target}
              aria-label={tx(pageTitles[target])}
              data-compact={compactTitles[target] && tx(compactTitles[target])}
              aria-current={page === target ? 'page' : undefined}
              onClick={() => navigate(target)}
            >
              <span>{tx(pageTitles[target])}</span>
            </button>
          ))}
        </nav>
      )}
    </>
  )
}
