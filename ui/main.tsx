import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { watchLauncher } from './launcher'
import {
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
  ArrowRight,
  BookOpen,
  Check,
  CalendarDays,
  ChevronsUpDown,
  SlidersHorizontal,
  CircleAlert,
  ClipboardCheck,
  Database,
  Eye,
  EyeOff,
  FolderHeart,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  Plus,
  RefreshCw,
  ShieldCheck,
  WalletCards,
} from 'lucide-react'
import { api, remember, sessionToken, errorText } from './api'
import type { Status, Auth, State, Page, Scope, Modal, Market, Ctx } from './types'
import { Brand, Context, Dialog, Field, Safety, Select, scopes, useTask, Loading } from './shared'
import { Insights } from './Insights'
import { Overview } from './Overview'
import {
  Accounts,
  AccountDetail,
  EditAccount,
  BalanceEdit,
  Plans,
  PaymentEdit,
  Special,
  Goals,
} from './Accounts'
import { ActivityPage, EventEdit } from './Activity'
import { History, SnapshotDialog } from './Review'
import { ThemePicker } from './Theme'
import { Help } from './Help'
import { MonthlyChecklist } from './MonthlyChecklist'
import { Markets, Override } from './Markets'
import { DataCenter, ImportDialog, Backup, Restore, ExportDialog, BatchDetail } from './DataCenter'
import './style.css'

type Section = {
  page: Page
  label: string
  icon: LucideIcon
  tabs?: readonly [Page, string][]
}

const nav: Section[] = [
  { page: 'overview', label: '财务总览', icon: LayoutDashboard },
  { page: 'accounts', label: '账户与资产', icon: WalletCards },
  { page: 'special', label: '专项资产', icon: FolderHeart },
  {
    page: 'checklist',
    label: '盘点与分析',
    icon: ClipboardCheck,
    tabs: [
      ['checklist', '月度对账'],
      ['insights', '资产分析'],
      ['history', '历史分析'],
      ['activity', '重大资产变动'],
    ],
  },
  {
    page: 'data',
    label: '数据与行情',
    icon: Database,
    tabs: [
      ['data', '数据管理'],
      ['markets', '行情中心'],
    ],
  },
]

function Welcome({
  status,
  onAuth,
  exit,
}: {
  status: Status
  onAuth: (a: Auth) => Promise<void>
  exit: () => Promise<void>
}) {
  const [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState(''),
    [restore, setRestore] = useState(false)
  const task = useTask(),
    exists = status.exists
  async function auth(action: string) {
    if (action === 'create' && password !== repeat) throw new Error('两次输入的口令不一致')
    const result = await api<Auth>('auth', { action, password: action === 'demo' ? '' : password })
    setPassword('')
    setRepeat('')
    await onAuth(result)
  }
  return (
    <main className="welcome">
      <section className="intro">
        <Brand />
        <div className="introWords">
          <h1>
            资产与变化，
            <br />
            一目了然。
          </h1>
        </div>
        <svg className="horizon" viewBox="0 0 720 590" preserveAspectRatio="xMidYMid slice" aria-hidden>
          <defs>
            <linearGradient id="tide" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#7dafff" stopOpacity=".19" />
              <stop offset="1" stopColor="#7dafff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M-20 328 Q85 180 232 252 T464 209 Q540 130 627 151 T748 32 V590 H-20Z" fill="url(#tide)" />
          {Array.from({ length: 28 }, (_, i) => (
            <path
              key={i}
              d={
                'M-20 ' +
                (328 + i * 9) +
                ' Q85 ' +
                (180 + i * 12) +
                ' 232 ' +
                (252 + i * 9) +
                ' T464 ' +
                (209 + i * 8) +
                ' Q540 ' +
                (130 + i * 12) +
                ' 627 ' +
                (151 + i * 10) +
                ' T748 ' +
                (32 + i * 14)
              }
              fill="none"
              stroke="#78acff"
              opacity={i === 0 ? 0.9 : 0.24}
              strokeWidth={i === 0 ? 2 : 1}
            />
          ))}
          {[
            [232, 252],
            [464, 209],
            [627, 151],
          ].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="5.5" fill="#e1efff" stroke="#245ce4" strokeWidth="2" />
          ))}
        </svg>
        <ThemePicker />
        <div className="introFoot">
          <ShieldCheck size={17} /> 本地加密存储 <span /> 版本 {status.version}
        </div>
      </section>
      <section className="access">
        <div className="accessInner">
          <div className="welcomeTools">
            <ThemePicker />
            {status.launcher && (
              <button className="link" disabled={task.pending} onClick={() => task.run(exit)}>
                退出程序
              </button>
            )}
          </div>
          <div className="mobileBrand">
            <Brand />
          </div>
          <h2>{exists ? '解锁账本' : '创建账本'}</h2>
          <form onSubmit={task.submit(() => auth(exists ? 'unlock' : 'create'))}>
            <Field label="解锁口令">
              <input
                type="password"
                autoFocus
                autoComplete={exists ? 'current-password' : 'new-password'}
                minLength={8}
                maxLength={256}
                placeholder={exists ? '请输入口令' : '至少 8 个字符'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {!exists && (
              <Field label="确认口令">
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  placeholder="再输入一次"
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </Field>
            )}
            {status.storageError && (
              <p role="alert" className="error">
                {status.storageError}
              </p>
            )}
            {task.alert}
            {!exists && <small>口令无法找回，请妥善保管。</small>}
            <button className="btn primary big" disabled={task.pending}>
              {exists ? '解锁账本' : '创建并进入'}
              <ArrowRight size={17} />
            </button>
          </form>
          <button
            type="button"
            className="btn big"
            disabled={task.pending}
            onClick={() => task.run(() => auth('demo'))}
          >
            <BookOpen size={16} />
            体验演示账本
          </button>
          <div className="accessBottom">
            {!exists ? (
              <button className="link" onClick={() => setRestore(true)}>
                从备份恢复
              </button>
            ) : (
              <Safety />
            )}
            <span>演示退出即清空</span>
          </div>
        </div>
      </section>
      {restore && <Restore close={() => setRestore(false)} onAuth={onAuth} />}
    </main>
  )
}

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
  const [stopped, setStopped] = useState(false)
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
  function go(p: Page, on?: string) {
    if (!leave()) return
    if (p !== page) setToast((current) => (current?.err ? current : null))
    if (p === 'checklist' && state) {
      const month = state.today.slice(0, 7)
      const current = state.checklist.drafts.find((d) => d.startsWith(month)) || state.today
      setCheckDate(on || (page !== 'overview' && checkDate) || current)
    }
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
      choose(s)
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
    setCheckDate('')
    setToast(null)
    choose('main')
    show('overview')
    setNav(false)
    api<Status>('status')
      .then(setStatus)
      .catch((e) => setError(errorText(e)))
  }, [clearSession])
  const lock = useCallback(() => {
    void api('lock', {}).catch(() => {})
    locked()
  }, [locked])
  async function auth(a: Auth) {
    remember(a.token)
    touch.current = Date.now()
    dirty.current = true
    setStatus(await api<Status>('status'))
    go('overview')
    await getState('main')
  }
  useEffect(() => {
    window.addEventListener('vaultlocked', locked)
    api<Status>('status')
      .then(async (r) => {
        setStatus(r)
        if (r.unlocked) await getState('main')
        else remember('')
      })
      .catch((e) => setError(errorText(e)))
    return () => window.removeEventListener('vaultlocked', locked)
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
        const ping = await api<{ market: Market; today: string; rev: number }>('ping', {
          activity: dirty.current,
          visible: !document.hidden,
        })
        dirty.current = false
        if (exiting) return
        if (
          st.rev !== ping.rev ||
          st.today !== ping.today ||
          st.market.revision !== ping.market.revision ||
          st.market.checkedMinute !== ping.market.checkedMinute
        ) {
          await reload()
        } else if (JSON.stringify(st.market) !== JSON.stringify(ping.market)) {
          setState((x) => x && { ...x, market: ping.market })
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
      const r = await api<{ id?: string; count?: number; warning?: string }>('mutate/' + cmd, {
        rev: state.rev,
        ...payload,
      })
      await reload()
      if (success || r.warning) msg(r.warning || success!, !!r.warning)
      return r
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
    auth,
    lock,
  }
  const view = state.current
  const section = nav.find((entry) => entry.page === page || entry.tabs?.some(([p]) => p === page))!
  const draftCount = state.checklist.drafts.length
  function navigate(target: Page) {
    if (page === target) {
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
  return (
    <Context.Provider value={ctx}>
      <div className={'shell' + (navOpen ? ' expanded' : '') + (collapsed ? ' collapsed' : '')}>
        {navOpen && <button className="shade" aria-label="关闭导航" onClick={closeDrawer} />}
        <aside className="side" ref={sidebar} id="navigation">
          <Brand />
          <div className="switcher" title={'切换账本 · ' + scopes[scope]}>
            <span className="bookIcon">
              <BookOpen size={17} />
            </span>
            <div>
              <small>{state.demo ? '演示账本' : '当前账本'}</small>
              <strong>{scopes[scope]}</strong>
            </div>
            <ChevronsUpDown size={16} />
            <Select value={scope} values={scopes} onChange={(v) => changeScope(v as Scope)} name="切换账本" />
          </div>
          <nav aria-label="主导航">
            {nav.map((entry) => (
              <button
                key={entry.page}
                title={entry.label}
                aria-label={entry.label}
                aria-current={entry === section ? 'page' : undefined}
                className={entry === section ? 'active' : ''}
                onClick={() => navigate(entry.page)}
              >
                <entry.icon size={19} />
                <span>{entry.label}</span>
                {entry.page === 'checklist' && draftCount > 0 && (
                  <i aria-hidden="true" title="暂存的月度对账">
                    {draftCount}
                  </i>
                )}
              </button>
            ))}
          </nav>
          <div className="sideAppearance">
            <ThemePicker />
          </div>
          <div className="sideBottom">
            <button className="secure" title="打开数据管理" onClick={() => navigate('data')}>
              <ShieldCheck size={18} />
              <div>
                <strong>{state.demo ? '退出即清空' : '本地加密'}</strong>
                <small>v{state.version}</small>
              </div>
            </button>
            <button
              className="icon sessionControl"
              title={status?.launcher ? '锁定或退出程序' : state.demo ? '退出演示' : '锁定账本'}
              aria-label={status?.launcher ? '锁定或退出程序' : state.demo ? '退出演示' : '锁定账本'}
              onClick={() => open({ type: 'lock' })}
            >
              <LockKeyhole size={17} />
              {status?.launcher && <span>退出</span>}
            </button>
          </div>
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
                <span className="desktop coverage">{latest}/15</span>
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
            <div className="pageHead">
              <div className="pageTitle">
                <h1>{section.label}</h1>
                {page === 'special' && (
                  <span className="scopeHint" title="本页合并展示个人与教育基金，同一账户只计一次">
                    {scopes.family}
                  </span>
                )}
              </div>
              <div className="headActions">
                {(page === 'accounts' || (page === 'overview' && !!view.count)) && (
                  <button
                    className={page === 'accounts' ? 'btn primary' : 'btn'}
                    onClick={() => open({ type: 'position' })}
                  >
                    <Plus size={17} />
                    添加账户
                  </button>
                )}

                {page === 'activity' && (
                  <button className="btn primary" onClick={() => open({ type: 'event' })}>
                    <Plus size={17} />
                    记录变动
                  </button>
                )}
                {page === 'markets' && (
                  <button
                    className="btn primary"
                    disabled={refreshing || state.market.offline}
                    onClick={() => refresh()}
                  >
                    <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
                    立即刷新
                  </button>
                )}
                {page === 'data' && (
                  <button className="btn primary" onClick={() => open({ type: 'import' })}>
                    <Plus size={16} />
                    导入表格
                  </button>
                )}

                {page === 'special' && (
                  <button className="btn primary" onClick={() => open({ type: 'goals' })}>
                    <SlidersHorizontal size={16} />
                    设置教育基金目标
                  </button>
                )}
              </div>
            </div>
            {section.tabs && (
              <nav className="sectionTabs" aria-label={section.label}>
                {section.tabs.map(([target, label]) => (
                  <button
                    key={target}
                    aria-current={page === target ? 'page' : undefined}
                    onClick={() => navigate(target)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            )}
            {state.warning && <p className="error">{state.warning}</p>}
            {page === 'overview' && <Overview />}
            {page === 'insights' && <Insights key={scope} />}
            {page === 'accounts' && <Accounts />}
            {page === 'activity' && <ActivityPage />}
            {page === 'checklist' && <MonthlyChecklist on={checkDate} date={setCheckDate} />}

            {page === 'history' && <History key={scope} />}
            {page === 'special' && <Special />}
            {page === 'markets' && <Markets />}
            {page === 'data' && <DataCenter />}
          </div>
        </main>
      </div>
      {modal?.type === 'position' && <EditAccount id={modal.id} category={modal.category} />}
      {modal?.type === 'detail' && <AccountDetail id={modal.id} />}
      {modal?.type === 'balance' && <BalanceEdit id={modal.id} line={modal.line} />}
      {modal?.type === 'event' && <EventEdit entry={modal.entry} seed={modal.seed} />}
      {modal?.type === 'plans' && <Plans />}
      {modal?.type === 'payment' && <PaymentEdit />}
      {modal?.type === 'goals' && <Goals />}
      {modal?.type === 'price' && <Override symbol={modal.symbol} date={modal.date} quote={modal.quote} />}
      {modal?.type === 'snapshot' && <SnapshotDialog id={modal.id} />}
      {modal?.type === 'import' && <ImportDialog />}
      {modal?.type === 'export' && <ExportDialog id={modal.id} />}
      {modal?.type === 'backup' && <Backup />}
      {modal?.type === 'restore' && <Restore close={() => open(null)} onAuth={auth} onVerified={reload} />}
      {modal?.type === 'batch' && <BatchDetail id={modal.id} />}
      {modal?.type === 'lock' && (
        <Dialog title={status?.launcher ? '锁定或退出' : state.demo ? '退出演示账本？' : '锁定当前账本？'}>
          <p>
            {state.demo
              ? '退出后清空演示内容，正式账本不受影响。'
              : status?.launcher
                ? '关闭最后一个账本页面会自动退出。'
                : '再次进入需要口令。'}
          </p>
          <div className="actions">
            <button className="btn" disabled={busy} onClick={() => open(null)}>
              取消
            </button>
            {status?.launcher && (
              <button
                type="button"
                disabled={busy}
                className="btn dangerText"
                onClick={() =>
                  void exit().catch((e) => {
                    open(null)
                    msg(errorText(e), true)
                  })
                }
              >
                退出程序
              </button>
            )}
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => {
                if (leave()) lock()
              }}
            >
              {state.demo ? '退出演示' : '确认锁定'}
            </button>
          </div>
        </Dialog>
      )}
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
