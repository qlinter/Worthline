import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { watchLauncher } from './launcher'
import {
  PanelLeftClose,
  PanelLeftOpen,
  BookOpen,
  Check,
  CalendarDays,
  ChevronsUpDown,
  SlidersHorizontal,
  CircleAlert,
  Eye,
  EyeOff,
  LockKeyhole,
  Menu,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { api, ApiError, remember, sessionToken, errorText } from './api'
import type { Status, Auth, State, Scope, Modal, Ctx, Market } from './types'
import { Brand, Context, Select, marketSymbols, Loading, monthEnd } from './shared'
import { analysisPages, type Page } from './pages'
import { nav, PageHeader } from './Navigation'
import { AppDialogs } from './AppDialogs'
import { Insights } from './Insights'
import { Overview } from './Overview'
import { Plans } from './Payments'
import { Accounts } from './Accounts'
import { Special } from './SpecialAssets'
import { ActivityPage } from './Activity'
import { AIAnalysis } from './AIAnalysis'
import { History } from './Review'
import { ThemePicker, useProfileTheme } from './Theme'
import { Help } from './Help'
import { MonthlyChecklist } from './MonthlyChecklist'
import { Markets } from './Markets'
import { DataCenter } from './DataCenter'
import { Welcome } from './Welcome'
import './style.css'

const sessionChanges =
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('worthline.session-change')

function App() {
  const [status, setStatus] = useState<Status | null>(null),
    [state, setState] = useState<State | null>(null)
  const [error, setError] = useState(''),
    [toast, setToast] = useState<{ s: string; err?: boolean } | null>(null)
  const [scope, choose] = useState<Scope>('main'),
    [page, show] = useState<Page>('overview'),
    [modal, open] = useState<Modal | null>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const [navOpen, setNav] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [hide, setHide] = useState(false),
    [busy, setBusy] = useState(false)
  const [checkDate, setCheckDate] = useState('')
  const [accountListVersion, resetAccountList] = useState(0)
  const [insightSource, locate] = useState('')
  const [specialId, filterSpecial] = useState('')
  const [stopped, setStopped] = useState(false)
  useProfileTheme(state?.storage?.backupTag, !!state?.demo)
  useEffect(() => {
    if (status?.launcher && !stopped) return watchLauncher()
  }, [status?.launcher, stopped])
  const sequence = useRef(0),
    timer = useRef(0),
    touch = useRef(Date.now()),
    dirty = useRef(false),
    saving = useRef(false)
  const msg = useCallback((s: string, err = false) => {
    setToast({ s, err })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), err ? 7000 : 3600)
  }, [])
  function leave() {
    return !document.documentElement.dataset.editing || window.confirm('还有未保存的对账内容，确定离开吗？')
  }
  async function exit() {
    if (busy || !leave()) return
    setBusy(true)
    try {
      await api('exit', { confirm: true })
      clearSession()
      setStopped(true)
    } finally {
      setBusy(false)
    }
  }
  function go(p: Page, target?: string) {
    if (!leave()) return
    if (p !== page) setToast((current) => (current?.err ? current : null))
    if (p === 'checklist' && state) {
      setCheckDate(target || checkDate || monthEnd(state.today))
    }
    if (!analysisPages.includes(p)) setCheckDate('')
    if (p === 'accounts' && target) {
      if (target !== scope) getState(target).catch((e) => msg(errorText(e), true))
      else resetAccountList((n) => n + 1)
    }
    locate(p === 'insights' ? target || '' : '')
    filterSpecial(p === 'special' ? target || '' : '')
    show(p)
    open(null)
    setNav(false)
    window.scrollTo(0, 0)
  }
  const getState = useCallback(async (s: Scope) => {
    const id = ++sequence.current,
      session = sessionToken()
    const res = await api<State>('state?scope=' + s)
    if (sequence.current === id && sessionToken() === session) {
      setState(res)
      choose(res.current.scope)
      setError('')
    }
  }, [])
  const reload = useCallback(() => getState(scope), [scope, getState])
  const clearSession = useCallback(() => {
    ++sequence.current
    remember('')
    open(null)
    setState(null)
    window.clearTimeout(timer.current)
  }, [])
  const locked = useCallback(() => {
    clearSession()
    setHide(false)
    setCollapsed(false)
    setCheckDate('')
    filterSpecial('')
    setToast(null)
    choose('main')
    show('overview')
    setNav(false)
    api<Status>('status')
      .then(setStatus)
      .catch((e) => setError(errorText(e)))
  }, [clearSession])
  const lock = useCallback(async () => {
    const previous = sessionToken()
    try {
      await api('lock', {})
    } catch {
      // Always clear the local view if the service disappeared or the token expired.
    } finally {
      if (sessionToken() === previous) locked()
      sessionChanges?.postMessage('changed')
    }
  }, [locked])
  function lockUser() {
    if (!busy && leave()) void lock()
  }
  async function auth(a: Auth) {
    remember(a.token)
    sessionChanges?.postMessage('changed')
    touch.current = Date.now()
    dirty.current = true
    setStatus(await api<Status>('status'))
    go('overview')
    await getState('main')
  }
  useEffect(() => {
    function syncSession() {
      const previous = sessionToken()
      api<Status>('status')
        .then((r) => {
          if (sessionToken() !== previous) return
          if (previous && !r.unlocked) locked()
          else setStatus(r)
        })
        .catch(() => {
          if (previous && sessionToken() === previous) locked()
        })
    }
    sessionChanges?.addEventListener('message', syncSession)
    window.addEventListener('vaultlocked', locked)
    api<Status>('status')
      .then(async (r) => {
        setStatus(r)
        if (r.unlocked) await getState('main')
        else remember('')
      })
      .catch((e) => setError(errorText(e)))
    return () => {
      sessionChanges?.removeEventListener('message', syncSession)
      window.removeEventListener('vaultlocked', locked)
    }
  }, [locked, getState])
  const current = useRef(state)
  current.current = state
  function closeDrawer() {
    setNav(false)
    requestAnimationFrame(() => menuButton.current?.focus())
  }
  useEffect(() => {
    if (!navOpen) return
    const full = window.matchMedia('(min-width:981px)')
    const close = () => setNav(false)
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeDrawer()
    }
    sidebar.current?.querySelector<HTMLButtonElement>('button.active')?.focus()
    full.addEventListener('change', close)
    window.addEventListener('keydown', escape)
    return () => {
      full.removeEventListener('change', close)
      window.removeEventListener('keydown', escape)
    }
  }, [navOpen])
  const ready = !!state
  useEffect(() => {
    if (!ready) return
    let exiting = false,
      polling = false,
      last = 0
    function touchNow() {
      touch.current = Date.now()
      dirty.current = true
    }
    async function poll() {
      const st = current.current
      if (!st || exiting || polling) return
      if (Date.now() - touch.current >= (st.storage?.minutes ?? 15) * 60_000) {
        lock()
        return
      }
      const active = st.market.busy.length > 0
      if (!active && Date.now() - last < 9500) return
      polling = true
      last = Date.now()
      try {
        const ping = await api<Pick<State, 'market' | 'today' | 'rev' | 'aiRevision' | 'warning'>>('ping', {
          activity: dirty.current,
          visible: !document.hidden,
        })
        dirty.current = false
        if (exiting) return
        if (
          st.rev !== ping.rev ||
          st.warning !== ping.warning ||
          st.today !== ping.today ||
          st.market.revision !== ping.market.revision ||
          st.market.checkedMinute !== ping.market.checkedMinute
        ) {
          await reload()
        } else if (
          st.aiRevision !== ping.aiRevision ||
          JSON.stringify(st.market) !== JSON.stringify(ping.market)
        ) {
          setState((x) => x && { ...x, market: ping.market, aiRevision: ping.aiRevision })
        }
      } catch (e) {
        if (!exiting && sessionToken()) msg(errorText(e), true)
      } finally {
        polling = false
      }
    }
    const interval = window.setInterval(poll, 1700)
    const events = ['keydown', 'pointerdown', 'wheel', 'input', 'pointermove']
    events.forEach((e) => window.addEventListener(e, touchNow, { passive: true }))
    const awake = () => {
      if (!document.hidden) {
        last = 0
        void poll()
      }
    }
    document.addEventListener('visibilitychange', awake)
    return () => {
      exiting = true
      window.clearInterval(interval)
      events.forEach((e) => window.removeEventListener(e, touchNow))
      document.removeEventListener('visibilitychange', awake)
    }
  }, [ready, lock, reload, msg])
  if (stopped)
    return (
      <main className="fail">
        <Brand />
        <h2>程序已退出</h2>
        <p>可以关闭此页。再次双击启动器即可打开。</p>
      </main>
    )
  if (!state) {
    if (error)
      return (
        <div className="fail">
          <Brand />
          <p>{error}</p>
          <button className="btn" onClick={() => location.reload()}>
            重新连接
          </button>
        </div>
      )
    if (!status) return <Loading />
    return <Welcome status={status} onAuth={auth} exit={exit} />
  }
  const mutate: Ctx['mutate'] = async (cmd, payload, success) => {
    if (saving.current) throw Error('上一项正在保存')
    saving.current = true
    setBusy(true)
    try {
      const r = await api<{ id?: string; count?: number; warning?: string; rev: number }>('mutate/' + cmd, {
        rev: state.rev,
        ...payload,
      })
      await reload()
      if (success || r.warning) msg(r.warning || success!, !!r.warning)
      if (cmd === 'special' && (!payload.id || payload.remove)) filterSpecial('')
      return r
    } catch (e) {
      // A write can race the next poll. Refresh the open editor without
      // retrying the rejected request or discarding any user input.
      if (e instanceof ApiError && e.status === 409 && ['position', 'balance', 'plan'].includes(cmd)) {
        await reload()
      }
      throw e
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const refresh = async (on?: string) => {
    try {
      const market = await api<Market>('refresh', on ? { on } : {})
      setState((s) => s && { ...s, market })
      msg(
        market.busy.length
          ? on && on !== state.today
            ? '已请求历史行情'
            : '正在更新行情'
          : '刚刚已请求过，请稍后再试',
      )
    } catch (e) {
      msg(errorText(e), true)
    }
  }
  const changeScope = (s: Scope) => {
    if (!leave()) return
    open(null)
    setNav(false)
    getState(s).catch((e) => msg(errorText(e), true))
  }
  const refreshing = state.market.busy.length > 0
  const ctx: Ctx = {
    scope,
    state,
    busy,
    refreshing,
    go,
    setScope: changeScope,
    open,
    msg,
    reload,
    mutate,
    refresh,
    lockUser,
  }
  const view = state.current
  const section = nav.find((entry) => entry.page === page || entry.tabs?.includes(page))!
  const { scopes, specialLinks } = state
  const selectedSpecial = specialLinks.some((s) => s.id === specialId) ? specialId : ''
  const needsMonthEnd =
    state.today === monthEnd(state.today) &&
    !state.reports.some((r) => r.kind === 'month' && r.on === state.today)
  function navigate(target: Page) {
    if (page === target) {
      if (target === 'special') filterSpecial('')
      setNav(false)
      window.scrollTo(0, 0)
      return
    }
    go(target)
  }
  const latest = Object.values(view.prices).filter(
    (q) => !q.stale && q.kind !== 'import' && q.kind !== 'manual',
  ).length
  const preview = state.demo && Object.values(view.prices).some((q) => q.kind === 'demo')
  const lockLabel = status?.launcher ? '锁定或退出程序' : state.demo ? '退出演示' : '锁定账本'
  return (
    <Context.Provider value={ctx}>
      <div className={'shell' + (navOpen ? ' expanded' : '') + (collapsed ? ' collapsed' : '')}>
        {navOpen && <button className="shade" aria-label="关闭导航" onClick={closeDrawer} />}
        <aside className="side" ref={sidebar} id="navigation">
          <Brand />
          <div className="bookDock">
            <div className="switcher" title={'切换账本 · ' + scopes[scope]}>
              <span className="bookIcon">
                <BookOpen size={17} />
              </span>
              <div>
                <small>{state.demo ? '演示账本' : scope === 'family' ? '合并视图' : '当前账本'}</small>
                <strong>{scopes[scope]}</strong>
              </div>
              <ChevronsUpDown size={16} />
              <Select value={scope} values={scopes} onChange={changeScope} name="切换账本" />
            </div>
            <button
              className="manageBooks"
              title="管理账本"
              aria-label="管理账本"
              onClick={() => open({ type: 'books' })}
            >
              <SlidersHorizontal size={17} />
              <span>管理账本</span>
            </button>
          </div>
          <nav aria-label="主导航">
            {nav.map((entry) => (
              <button
                key={entry.page}
                title={entry.label}
                aria-label={entry.label}
                aria-current={entry === section ? 'page' : undefined}
                className={entry === section ? 'active' : ''}
                onClick={() =>
                  navigate(entry.page === 'checklist' && !needsMonthEnd ? 'insights' : entry.page)
                }
              >
                <entry.icon size={19} />
                <span>{entry.label}</span>
              </button>
            ))}
          </nav>
          <div className="sideAppearance">
            <Help page={page} sidebar />
            <ThemePicker />
          </div>
          <div className="sideBottom">
            {state.storage ? (
              <button
                className="profileSwitch"
                aria-label="切换用户"
                title={state.storage.username + ' · 切换用户'}
                onClick={lockUser}
                disabled={busy}
              >
                <UserRound size={16} />
                <span>{state.storage.username}</span>
                <ChevronsUpDown size={13} />
              </button>
            ) : (
              <span className="demoProfile">演示账本</span>
            )}
            <button
              className="icon sessionControl"
              title={lockLabel}
              aria-label={lockLabel}
              onClick={() => open({ type: 'lock' })}
            >
              <LockKeyhole size={15} />
              <span>{status?.launcher || state.demo ? '退出' : '锁定'}</span>
            </button>
          </div>
          <small className="sideVersion">
            <ShieldCheck size={12} />
            {state.demo ? '退出即清空' : '本地加密'} ·{' '}
            {status?.build ? '构建 ' + status.build : 'v' + state.version}
          </small>
        </aside>
        <main className="main" inert={navOpen} data-page={page}>
          <header className="topline">
            <div className="inline">
              <button
                ref={menuButton}
                aria-controls="navigation"
                aria-label="展开导航"
                aria-expanded={navOpen}
                className="icon mobile"
                onClick={() => setNav(true)}
              >
                <Menu />
              </button>
              <button
                className="icon desktop railToggle"
                title={collapsed ? '展开侧栏' : '收起侧栏'}
                aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
                aria-controls="navigation"
                aria-expanded={!collapsed}
                onClick={() => setCollapsed(!collapsed)}
              >
                {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              </button>
              <span className={collapsed ? 'bookTitle' : 'mobile bookTitle'}>{scopes[scope]}</span>
              <span className="stampDate desktop" title="北京时间">
                <CalendarDays size={15} />
                <time dateTime={state.today}>{state.today}</time>
              </span>
              {state.demo && (
                <button className="demoTag" onClick={() => open({ type: 'lock' })}>
                  演示 · 退出
                </button>
              )}
            </div>
            <div className="tools">
              <button className="marketChip" onClick={() => navigate('markets')}>
                <i className={'dot ' + (state.market.offline || (!latest && !refreshing) ? 'amber' : '')} />
                {state.market.offline
                  ? '离线模式'
                  : refreshing
                    ? '更新中'
                    : preview
                      ? '模拟行情'
                      : state.settings.auto
                        ? '自动行情'
                        : '手动更新'}
                <span className="desktop coverage">
                  {latest}/{marketSymbols.length}
                </span>
              </button>
              {page !== 'markets' && !state.market.offline && (
                <button
                  className="icon"
                  disabled={refreshing}
                  title="刷新行情"
                  aria-label="刷新行情"
                  onClick={() => refresh()}
                >
                  <RefreshCw className={refreshing ? 'spin' : ''} />
                </button>
              )}
              <span className="toolRule" aria-hidden />
              <Help page={page} />
              <button
                className="icon"
                aria-label="隐藏财务信息"
                title="隐私模式"
                onClick={() => setHide(true)}
              >
                <Eye />
              </button>
            </div>
          </header>
          <div className="body">
            <PageHeader
              section={section}
              page={page}
              navigate={navigate}
              selectedSpecial={selectedSpecial}
              filterSpecial={filterSpecial}
            />
            {state.warning && <p className="error">{state.warning}</p>}
            {page === 'overview' && <Overview />}
            {page === 'payments' && <Plans />}
            {page === 'insights' && <Insights key={scope} source={insightSource} />}
            {page === 'ai' && <AIAnalysis key={scope} />}
            {page === 'accounts' && <Accounts key={scope + ':' + accountListVersion} />}
            {page === 'activity' && <ActivityPage />}
            {page === 'checklist' && <MonthlyChecklist on={checkDate} date={setCheckDate} />}

            {page === 'history' && <History key={scope} />}
            {page === 'special' && <Special selected={selectedSpecial} />}
            {page === 'markets' && <Markets />}
            {page === 'data' && <DataCenter />}
          </div>
        </main>
      </div>
      {modal && <AppDialogs modal={modal} launcher={!!status?.launcher} exit={exit} auth={auth} />}
      {toast && (
        <div className={'toast ' + (toast.err ? 'bad' : '')} role="status">
          {toast.err ? <CircleAlert /> : <Check />}
          {toast.s}
        </div>
      )}
      {hide && (
        <div
          className="curtain"
          ref={(el) => {
            el?.querySelector('button')?.focus()
          }}
        >
          <EyeOff size={36} />
          <h2>财务信息已隐藏</h2>
          <div className="row">
            <button className="btn primary" onClick={() => setHide(false)}>
              恢复显示
            </button>
            <button className="btn" onClick={lock}>
              锁定账本
            </button>
          </div>
        </div>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
