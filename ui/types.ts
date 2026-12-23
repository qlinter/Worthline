export type Scope = string
export type Book = {
  id: string
  name: string
  included: boolean
  accounts: number
  entries: number
  plans: number
  allocated: number
}
export type BookNames = Record<string, string>
export const pageTitles = {
  overview: '财务总览',
  accounts: '账户与资产',
  special: '专项资产',
  checklist: '月度对账',
  insights: '资产分析',
  history: '历史分析',
  activity: '重大资产变动',
  data: '数据管理',
  markets: '行情中心',
} as const
export type Page = keyof typeof pageTitles
export type OptionMap = Record<string, { name: string; base: string }>
export type Modal =
  | { type: 'position'; id?: string; category?: string; line?: Line }
  | { type: 'categories'; selected?: string }
  | { type: 'detail'; id: string; holding?: Line }
  | { type: 'event'; entry?: Change; seed?: Omit<Change, 'id'> }
  | { type: 'plans' }
  | { type: 'payment' }
  | { type: 'books' }
  | { type: 'special'; id?: string }
  | { type: 'price'; symbol?: string; date?: string; quote?: Quote }
  | { type: 'backup' }
  | { type: 'restore' }
  | { type: 'export'; id?: string }
  | { type: 'import' }
  | { type: 'batch'; id: string }
  | { type: 'snapshot'; id: string }
  | { type: 'privacy' }
  | { type: 'lock' }
export type Position = {
  id: string
  name: string
  category: string
  categoryKey?: string
  categoryLabel?: string
  unit: string
  book: Scope
  region: string
  area?: string
  custody?: string
  custodyLabel?: string
  wallet?: string
  calcRule?: string
  redeemConfirmed?: boolean
  redeemDays?: number
  capitalBack?: string
  dividends?: string
  dividendOn?: string
  use: string
  useKey?: string
  useLabel?: string
  share: string
  due: string
  institution: string
  cost: string
  equity: string
  network: string
  note: string
  renew: boolean
  certain: boolean
  start: string
  source: string
  closed?: string
  origin?: string
}
export type Line = Position & {
  checked: string
  actual: string
  basis: string
  value: string
  base: string
  price: string | null
  fx: string | null
  portion: string
  required: string[]
  missing: string[]
  stale: string[]
  sign: number
  cny: string | null
  free: string
  transit?: boolean
  observation: string
}
export type Quote = {
  symbol: string
  unit: string
  price: string
  source: string
  at: string
  received: string
  kind: string
  path: string
  historical: boolean
  stale: boolean
  on: string
  until?: string
  batch?: string
  cached?: boolean
}
export type View = {
  on: string
  scope: Scope
  prices: Record<string, Quote>
  missing: string[]
  stale: string[]
  lines: Line[]
  assets: string
  debts: string
  cash: string
  allCash: string
  bookNames?: BookNames
  net: string
  count: number
  checked: number
}
export type Direction = '增加' | '减少' | '内部调整'
export type Change = {
  id: string
  on: string
  book: Scope
  type: string
  direction: Direction
  amount: string
  note: string
  void?: string
  reason?: string
}
export type ChangeSummary = {
  rows: Change[]
  groups: { type: string; direction: Direction; amount: string; count: number }[]
  increase: string
  decrease: string
  internal: string
  net: string
}
export type Entry = {
  id: string
  src: string
  dst: string
  on: string
  type: string
  amount: string
  received: string
  unit: string
  targetUnit: string
  note: string
  fee: string
  cny: string | null
  pending: boolean
  arrived?: string
  void?: string
  reason?: string
  included: boolean
}
export type Report = {
  bookNames?: BookNames
  id: string
  on: string
  scope: Scope
  version: number
  kind: string
  reason: string
  previous: string
  created: string
  net: string
  assets: string
  debts: string
  cash: string
  count: number
  note: string
  current: boolean
  review: boolean
}
export type Evidence = {
  id: string
  position: string
  name: string
  on: string
  at: string
  size: number
  digest: string
}
export type Snapshot = View &
  Report & {
    events: Entry[]
    evidence?: Evidence[]
    diff: { position: string; expected: string; delta: string; mode: string }[]
  }
export type Delta = {
  total: string
  parts: Record<string, string>
  rounding: string
  accounts: { id: string; name: string; delta: string; from: string; to: string }[]
  events: Entry[]
}
export type Market = {
  busy: string[]
  message: string
  revision: number
  checkedMinute: number
  offline: boolean
  minute: boolean
  sources: { id: string; received: string; on: string; notes: string[]; count: number }[]
}
export type Plan = {
  id: string
  book?: string
  name: string
  amount: string
  due: string
  income: boolean
  done: boolean
}
export type Liquidity = {
  days: number
  initial: string
  end: string
  low: string
  first: string | null
  gap: string
  schedule: { name: string; cny: string; unit: string; value: string; due: string }[]
  unknown: string[]
  timeline: { on: string; cash: string }[]
}
export type Item = {
  mode: 'keep' | 'actual' | 'zero' | 'unchecked'
  value: string
  note?: string
  reference?: string
}
export type Draft = {
  id: string
  on: string
  scope: Scope
  items: Record<string, Item>
  state: string
  note: string
  at: string
  kind: string
  baseRev: number
}
export type Summary = {
  id: string
  filename: string
  format: string
  count: number
  verified?: number
  at: string
  on: string
  undone?: string
  comparison?: Record<string, { legacy: string; diff: string | null; net: string; missing: string[] }>
}
export type ChangeDetail = {
  before: string | null
  previousChecked: string | null
  beforeCny: string | null
  after: string | null
  delta: string | null
  amount: string | null
  alert: boolean
  delayed: boolean
}
export type Distribution = {
  name: string
  amount: string
  quantity: string
  unit: string
  percent: string
  ids: string[]
  missing: number
}
export type Analysis = {
  institutions: Record<string, string>
  prefs: { fx: Record<string, string>; change: string; limit: string }
  fixed: { net: string | null; diff: string | null; missing: string[] }
  changes: Record<string, ChangeDetail>
  groups: Record<string, Distribution[]>
  checks: { id: string; name: string; kind: string; reason: string }[]
  layers: Record<string, string>
  available: Record<string, string>
  tree: { order: string[]; expanded: string[]; hideZero: boolean }
}
export type State = {
  books: Book[]
  owners: BookNames
  scopes: BookNames
  bookNames: BookNames
  members: string[]
  specialLinks: { id: string; name: string; kind: string; categories: string[] }[]
  withReturns: string[]
  analysis: Analysis
  version: string
  today: string
  rev: number
  demo: boolean
  current: View
  positions: Position[]
  legacyEvents: Entry[]
  market: Market
  settings: { auto: boolean; goal: string }
  categoryRules: Record<string, string>
  ruleDefaults: Record<'category' | 'use', Record<string, string>>
  ruleNames: Record<'category' | 'use', Record<string, string>>
  categories: string[]
  categoryOptions: OptionMap
  uses: string[]
  useOptions: OptionMap
  custodies: string[]
  custodyOptions: OptionMap
  units: string[]
  changeTypes: Record<string, Direction>
  drafts: Draft[]
  checklist: { count: number; checked: number; drafts: string[] }
  backupStatus: {
    filename: string
    destination: 'folder' | 'download' | ''
    verifiedEarlier: boolean
    exported: string
    verified: string
    exportDays: number | null
    verifyDays: number | null
    latestVerified: boolean
    interval: number
    exportDue: boolean
    verifyDue: boolean
  }
  reports: Report[]
  delta: Delta | null
  estimates: { on: string; scope: Scope; net: string; count: number; checked: number; backfilled: boolean }[]
  plans: Plan[]
  liquidity: Liquidity[]
  folder: string
  storage: {
    username: string
    backupTag: string
    ledger: string
    backup: string
    filename: string
    defaultLedger: string
    defaultBackup: string
    minutes: number
    backupFrequency: 'rolling' | 'save' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'off'
    choices: number[]
    canOpen: boolean
  } | null
  backups: string[]
  imports: Summary[]
  warning: string
  audit: { action: string; time: string; id: string; rev: number }[]
}
export type Status = {
  launcher: boolean
  storageError?: string
  needsAccount: boolean
  canAddAccount: boolean
  exists: boolean
  unlocked: boolean
  version: string
  today: string
  idle: number
  offline: boolean
}
export type Auth = { token: string; demo: boolean }
export type Data = Record<string, unknown>
export type Ctx = {
  state: State
  scope: Scope

  busy: boolean
  refreshing: boolean
  go: (page: Page, target?: string) => void
  setScope: (s: Scope) => void
  open: (modal: Modal | null) => void
  msg: (s: string, err?: boolean) => void
  reload: () => Promise<void>
  mutate: (
    cmd: string,
    payload: Data,
    msg?: string,
  ) => Promise<{ id?: string; count?: number; warning?: string; rev: number }>
  refresh: (on?: string) => Promise<void>
  auth: (a: Auth) => Promise<void>
  lock: () => void
  switchAccount: () => void
}
