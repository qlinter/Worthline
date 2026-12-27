import { tx } from './i18n'
import { useLayoutEffect, useState } from 'react'
import {
  BookOpen,
  BookMarked,
  ChevronDown,
  ChevronsUpDown,
  LockKeyhole,
  Settings,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react'
import { nav } from './Navigation'
import { type Page } from './pages'
import { Brand, Select, monthEnd, useBook } from './shared'
import { Help } from './Help'
import { LanguagePicker } from './Language'
import { ThemePicker } from './Theme'

type Props = {
  page: Page
  active: Page
  navigate: (target: Page) => void
  close: () => void
  launcher?: boolean
}

export function SidePanel({ page, active, navigate, close, launcher }: Props) {
  const { state, scope, setScope, open, busy, lockUser } = useBook()
  const { scopes } = state
  const [expanded, setExpanded] = useState(active === 'data')
  const settingsActive = active === 'data' && !expanded
  // Settle the menu before the new section is visible, including direct shortcuts to prices.
  useLayoutEffect(() => setExpanded(active === 'data'), [active])
  const needsMonthEnd =
    state.today === monthEnd(state.today) &&
    !state.reports.some((r) => r.kind === 'month' && r.on === state.today)
  const lockLabel = launcher ? tx('锁定或退出程序') : state.demo ? tx('退出演示') : tx('锁定账本')
  const link = (item: (typeof nav)[number]) => (
    <button
      key={item.page}
      title={tx(item.label)}
      aria-label={tx(item.label)}
      aria-current={active === item.page ? 'page' : undefined}
      className={active === item.page ? 'active' : ''}
      onClick={() => navigate(item.page === 'checklist' && !needsMonthEnd ? 'insights' : item.page)}
    >
      <item.icon size={19} aria-hidden />
      <span>{tx(item.label)}</span>
    </button>
  )

  return (
    <>
      <div className="sideBrand">
        <Brand />
        <button
          className="mobile icon drawerClose"
          title={tx('关闭导航')}
          aria-label={tx('关闭导航')}
          onClick={close}
        >
          <X aria-hidden />
        </button>
      </div>
      <div className="bookDock">
        <div className="switcher" title={tx('切换账本 · {0}', scopes[scope])}>
          <span className="bookIcon">
            <BookOpen size={17} />
          </span>
          <div>
            <small>{scope === 'family' ? tx('合并视图') : tx('当前账本')}</small>
            <strong>{scopes[scope]}</strong>
          </div>
          <ChevronsUpDown size={16} />
          <Select value={scope} values={scopes} onChange={setScope} name={tx('切换账本')} />
        </div>
      </div>
      <nav aria-label={tx('主导航')}>
        {nav.filter((item) => item.page !== 'data').map(link)}
        <button
          type="button"
          className={settingsActive ? 'settingsToggle active' : 'settingsToggle'}
          title={tx('设置')}
          aria-label={tx('设置')}
          aria-expanded={expanded}
          aria-controls="settingsList"
          aria-current={settingsActive ? 'location' : undefined}
          onClick={() => setExpanded(!expanded)}
        >
          <Settings aria-hidden />
          <span>{tx('设置')}</span>
          <ChevronDown className="settingsArrow" aria-hidden />
        </button>
        <div
          className="settingsList"
          id="settingsList"
          role="group"
          aria-label={tx('设置')}
          hidden={!expanded}
        >
          {nav.filter((item) => item.page === 'data').map(link)}
          <button
            type="button"
            title={tx('管理账本')}
            aria-label={tx('管理账本')}
            onClick={() => open({ type: 'books' })}
          >
            <BookMarked aria-hidden />
            <span>{tx('管理账本')}</span>
          </button>
          <ThemePicker />
          <LanguagePicker />
          <Help page={page} />
        </div>
      </nav>
      <div className="sideBottom">
        {state.storage ? (
          <button
            className="profileSwitch"
            aria-label={tx('切换用户')}
            title={tx('{0} · 切换用户', state.storage.username)}
            onClick={lockUser}
            disabled={busy}
          >
            <UserRound size={16} />
            <span>{state.storage.username}</span>
            <ChevronsUpDown size={13} />
          </button>
        ) : (
          <span className="demoProfile">{tx('演示账本')}</span>
        )}
        <button
          className="icon sessionControl"
          title={lockLabel}
          aria-label={lockLabel}
          onClick={() => open({ type: 'lock' })}
        >
          <LockKeyhole size={15} />
          <span>{launcher || state.demo ? tx('退出') : tx('锁定')}</span>
        </button>
      </div>
      <small className="sideVersion">
        <ShieldCheck size={12} />
        {state.demo ? tx('退出即清空') : tx('本地加密')}
      </small>
    </>
  )
}
