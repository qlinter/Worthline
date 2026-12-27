import { countLabel, isEnglish, tx } from './i18n'
import { cash, qty } from './amounts'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  ReactNode,
  FormEvent,
} from 'react'
import {
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Info,
  LoaderCircle,
  X,
} from 'lucide-react'
import type { Ctx, Entry, Line, Position, Quote, State } from './types'
import { errorText } from './api'
export const Context = createContext<Ctx | null>(null)
export const useBook = () => useContext(Context)!
// An editor can sit above an unfinished worksheet. Closing one must not clear the other.
const editors = new Set<symbol>()
function warnBeforeLeaving(e: BeforeUnloadEvent) {
  e.preventDefault()
  e.returnValue = ''
}
export function useWindowGuard(dirty: boolean) {
  const [id] = useState(() => Symbol())
  const release = useCallback(() => {
    if (!editors.delete(id) || editors.size) return
    window.removeEventListener('beforeunload', warnBeforeLeaving)
    delete document.documentElement.dataset.editing
  }, [id])
  useLayoutEffect(() => {
    if (!dirty) return
    editors.add(id)
    window.addEventListener('beforeunload', warnBeforeLeaving)
    document.documentElement.dataset.editing = 'true'
    return release
  }, [dirty, id, release])
  return release
}

export function useEditGuard(dirty: boolean) {
  const { busy, open } = useBook()
  const saved = useWindowGuard(dirty)
  const dismiss = () => {
    if (!busy && (!dirty || window.confirm(tx('有未保存的修改，确定放弃吗？')))) open(null)
  }
  return { dismiss, saved }
}

export function marketSymbols(state: State, kind?: 'fx' | 'coin', includeInactive = false) {
  return Object.keys(state.currencies).filter(
    (k) =>
      k !== 'CNY' &&
      (!kind || state.currencies[k].kind === kind) &&
      (includeInactive || state.currencies[k].enabled),
  )
}
export const debts = ['借款', '信用卡', '应付']
export const isCoin = (state: State, unit: string) => state.currencies[unit]?.kind === 'coin'

// Dates already use the book's Beijing calendar day. Never convert via the device time zone.
const englishDay = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const englishShort = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export function displayDay(s: string, compact = false) {
  const d = Date.parse(s.slice(0, 10) + 'T00:00:00Z')
  if (isEnglish() && Number.isFinite(d)) return (compact ? englishShort : englishDay).format(d)
  return compact ? s.slice(5, 10).replace('-', '/') : s.slice(0, 10)
}
export const shortDate = (s: string) => displayDay(s, true)
export const time = (s?: string) => (s ? displayDay(s) + s.slice(10, 16).replace('T', ' ') : '—')
export const quoted = (q: Quote) =>
  ['reference', 'portfolio', 'manual', 'import', 'demo'].includes(q.kind) ? q.at.slice(0, 10) : time(q.at)
export function offset(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export function monthEnd(month: string, monthsAgo = 0) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number - monthsAgo, 0)).toISOString().slice(0, 10)
}
export const previousMonthEnd = (day: string) => monthEnd(day, 1)
// Apply the liability sign to the decimal string, including values beyond Number.MAX_SAFE_INTEGER.
export function signedCash({ cny, sign }: Pick<Line, 'cny' | 'sign'>) {
  return cash(cny === null || sign > 0 ? cny : '-' + cny)
}
export const tone = (n: number | string) => (+n === 0 ? 'muted' : +n > 0 ? 'positive' : 'negative')
/** Preserve the full units entered while reserving a column for the currency code. */
export function balance(state: State, value: string | null | undefined, unit: string) {
  return qty(value, !unit || isCoin(state, unit) ? 0 : 2)
}
export function UnitAmount({ value, unit }: { value: string | null | undefined; unit: string }) {
  const { state } = useBook()
  const display = balance(state, value, unit)
  return (
    <span className="amountUnit">
      <span>{display}</span>
      <span className="unitCode">{unit}</span>
    </span>
  )
}
export function Brand() {
  return (
    <div className="brand">
      <svg className="brandMark" viewBox="0 0 36 36" width="34" height="34" aria-hidden>
        <rect width="36" height="36" rx="10" fill="currentColor" />
        <path
          d="M6 11.5 11.5 25 18 13.5 23.8 25 30 9M23.5 12 30 9l-.3 7"
          fill="none"
          stroke="var(--logo-ink,#fff)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>Worthline</span>
    </div>
  )
}
export function Secret({ children }: { children: ReactNode }) {
  return <span className="secret">{children}</span>
}
export function Note({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <div className={'note ' + (warn ? 'warn' : '')}>
      <Info size={16} />
      <div>{children}</div>
    </div>
  )
}
export function Empty({ title, desc, action }: { title: string; desc?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="emptyMark">
        <i />
        <i />
        <i />
      </div>
      <strong>{title}</strong>
      {desc && <p>{desc}</p>}
      {action}
    </div>
  )
}
export function More({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button className="link" onClick={onClick}>
      {children}
      <ArrowRight size={15} />
    </button>
  )
}
export function MoveButtons({
  index,
  count,
  label,
  module = false,
  onMove,
}: {
  index: number
  count: number
  label: string
  module?: boolean
  onMove: (next: number) => void
}) {
  function button(delta: number, Icon: typeof ArrowUp) {
    const next = index + delta
    const action = module
      ? delta < 0
        ? '上移模块 {0}'
        : '下移模块 {0}'
      : delta < 0
        ? '上移 {0}'
        : '下移 {0}'
    return (
      <button
        type="button"
        className="icon"
        title={delta < 0 ? tx('前移') : tx('后移')}
        aria-label={tx(action, label)}
        disabled={next < 0 || next >= count}
        onClick={() => onMove(next)}
      >
        <Icon size={module ? 24 : 14} />
      </button>
    )
  }
  return (
    <>
      {button(-1, ArrowUp)}
      {button(1, ArrowDown)}
    </>
  )
}

export function Tag({ children, kind = '' }: { children: ReactNode; kind?: string }) {
  return <span className={'tag ' + kind}>{children}</span>
}
export function Field({
  label,
  children,
  hint,
  wide,
}: {
  label: string
  children: ReactNode
  hint?: ReactNode
  wide?: boolean
}) {
  return (
    <label className={'field ' + (wide ? 'wide' : '')}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
type FilePickerProps = Pick<
  ComponentProps<'input'>,
  'ref' | 'accept' | 'required' | 'disabled' | 'onChange'
> & { label: string; hideLabel?: boolean }

// Let WebView2 handle the picker, keyboard and file drops. Its built-in caption follows Windows.
export function FilePicker({ label, hideLabel, onChange, ...input }: FilePickerProps) {
  const [name, setName] = useState('')
  const control = (
    <span className="filePicker">
      <input
        {...input}
        type="file"
        aria-label={label}
        onChange={(event) => {
          onChange?.(event)
          // A single-use import clears its input to allow reselecting the same file.
          setName(event.currentTarget.files?.[0]?.name ?? '')
        }}
      />
      <span aria-hidden>{tx('选择文件')}</span>
      <span aria-hidden>{name || tx('未选择文件')}</span>
    </span>
  )
  return hideLabel ? control : <Field label={label}>{control}</Field>
}

export function LoginName({
  value,
  onChange,
  label = tx('用户名'),
  disabled = false,
  autoFocus = false,
  backup = false,
}: {
  value: string
  onChange: (value: string) => void
  label?: string
  disabled?: boolean
  autoFocus?: boolean
  backup?: boolean
}) {
  return (
    <Field label={label}>
      <input
        type="text"
        name={backup ? 'backupUsername' : 'username'}
        autoComplete={backup ? 'off' : 'username'}
        autoCapitalize="none"
        spellCheck={false}
        autoCorrect="off"
        autoFocus={autoFocus}
        required={!backup}
        maxLength={32}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={backup ? tx('仅旧版备份可留空') : tx('请输入用户名')}
      />
    </Field>
  )
}

export function Select({
  field,
  value,
  values,
  onChange,
  disabled,
  name,
}: {
  field?: string
  value: string
  values: readonly string[] | Record<string, string>
  onChange: (s: string) => void
  disabled?: boolean
  name?: string
}) {
  const opts = Array.isArray(values) ? values.map((s) => [s, s]) : Object.entries(values)
  return (
    <select
      name={field}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      aria-label={name}
    >
      {opts.map(([k, l]) => (
        <option key={k} value={k}>
          {l}
        </option>
      ))}
    </select>
  )
}
export function Tabs({
  items,
  value,
  onChange,
}: {
  items: Record<string, string>
  value: string
  onChange: (s: string) => void
}) {
  return (
    <div className="seg">
      {Object.entries(items).map(([k, label]) => (
        <button
          key={k}
          type="button"
          className={k === value ? 'chosen' : ''}
          onClick={() => onChange(k)}
          aria-pressed={value === k}
        >
          {tx(label)}
        </button>
      ))}
    </div>
  )
}
export function Panel({
  title,
  action,
  children,
  className = '',
}: {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={'panel ' + className}>
      <div className="panelHead">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
export function Dialog({
  title,
  desc,
  children,
  large = false,
  close,
}: {
  title: string
  desc?: string
  children: ReactNode
  large?: boolean
  close?: () => void
}) {
  const ctx = useContext(Context)
  const ref = useRef<HTMLDialogElement>(null)
  const dismiss = () => {
    if (!ctx?.busy) {
      if (close) close()
      else ctx?.open(null)
    }
  }
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={large ? 'large' : ''}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <div className="dialogHeader">
        <div>
          <h2>{title}</h2>
          {desc && <p>{desc}</p>}
        </div>
        <button type="button" className="icon" aria-label={tx('关闭')} onClick={dismiss}>
          <X />
        </button>
      </div>
      <div className="dialogBody">{children}</div>
    </dialog>
  )
}
export function Actions({
  label,
  disabled,
  cancel,
  cancelLabel = tx('取消'),
  children,
}: {
  label: string
  disabled?: boolean
  cancel?: () => void
  cancelLabel?: string
  children?: ReactNode
}) {
  const ctx = useContext(Context)
  return (
    <div className="actions">
      {children}
      <button type="button" className="btn" onClick={() => (cancel ? cancel() : ctx?.open(null))}>
        {cancelLabel}
      </button>
      <button type="submit" className="btn primary" disabled={disabled || ctx?.busy}>
        {ctx?.busy && <LoaderCircle size={16} className="spin" />}
        {label}
      </button>
    </div>
  )
}
export function useTask() {
  const [pending, set] = useState(false),
    [error, fail] = useState('')
  const running = useRef(false)
  async function run(fn: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    set(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
      running.current = false
    }
  }
  const submit = (fn: () => Promise<unknown>) => (e: FormEvent) => {
    e.preventDefault()
    void run(fn)
  }
  const alert = error ? (
    <div role="alert" className="error">
      {error}
    </div>
  ) : null
  return { pending, error, alert, run, submit, fail }
}
export function Loading({ error }: { error?: string }) {
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    )
  return (
    <div className="loading">
      <LoaderCircle className="spin" size={22} />
      {tx('正在读取…')}
    </div>
  )
}
export function usePagination<T>(rows: T[], size = 15) {
  const [page, setPage] = useState(0)
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1))
  return {
    offset: index * size,
    items: rows.slice(index * size, (index + 1) * size),
    setPage,
    controls: <Pages n={rows.length} size={size} index={index} change={setPage} />,
  }
}

function Pages({
  n,
  index,
  change,
  size,
}: {
  n: number
  index: number
  change: (i: number) => void
  size: number
}) {
  if (n <= size) return null
  return (
    <div className="pages">
      <span>
        {tx('共')} {n} {countLabel(n, '项')}
      </span>
      <button
        type="button"
        className="icon"
        disabled={!index}
        onClick={() => change(index - 1)}
        aria-label={tx('上一页')}
      >
        <ChevronLeft />
      </button>
      {index + 1} / {Math.ceil(n / size)}
      <button
        type="button"
        className="icon"
        disabled={index + 1 >= Math.ceil(n / size)}
        onClick={() => change(index + 1)}
        aria-label={tx('下一页')}
      >
        <ChevronRight />
      </button>
    </div>
  )
}
export function EventName({ item, positions }: { item: Entry; positions: Position[] }) {
  const names = (id: string) => positions.find((p) => p.id === id)?.name || tx('其他账户')
  return <Secret>{[item.src, item.dst].filter(Boolean).map(names).join(' → ')}</Secret>
}
