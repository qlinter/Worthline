import { tx } from './i18n'
import { groupLabel } from './displayLabels'
import { usePreview } from './useResource'
import { useBook } from './shared'
import type { Data, State } from './types'

export type AmountParts = { amount: string; parts: Record<string, string | null> }
export type Target = { low: string; target: string; high: string }
type Allocation = AmountParts &
  Target & { key: string; ratio: string | null; drift: string | null; alert: boolean }
type Limits = Record<string, string>
type Metric = {
  key: string
  labels: string[]
  ratio: string | null
  limit: string | null
  direction: 'min' | 'max'
  alert: boolean
  numerator: AmountParts
  denominator: AmountParts
}
type Horizon = AmountParts & { days: number; now: AmountParts; mature: AmountParts; redeem: AmountParts }
export type Health = {
  metrics: Metric[]
  concentration: Metric[]
  categories: Record<string, AmountParts>
  windows: Horizon[]
  exposure: (AmountParts & { code: string })[]
  allocations: Allocation[]
  prefs: { limits: Limits; targets: Record<string, Target> }
  days: number
  undated: string[]
}
export type CrossTable = {
  row: string
  column: string
  rows: (AmountParts & { key: string })[]
  columns: (AmountParts & { key: string })[]
  cells: (AmountParts & { x: string; y: string })[]
}
const horizons = [7, 30, 90, 180, 365]
export const dayLabels = () => Object.fromEntries(horizons.map((k) => [k, tx('{0} 天', k)]))
export const dims = {
  category: '资产分类',
  region: '地区',
  currency: '币种',
  institution: '机构',
  liquidity: '流动性',
  custody: '托管方式',
  book: '账本',
}

export function label(state: State, dim: string, key: string) {
  if (dim === 'account' || dim === 'topAccounts')
    return state.current.lines.find((l) => l.id === key)?.name ?? '—'
  if (dim === 'category') return state.categoryOptions[key]?.name ?? key
  if (dim === 'book') return state.bookNames[key] ?? key
  return groupLabel(state, dim, key)
}

export function useAnalysis<T>(request: Data | null, delay = 0) {
  const { state } = useBook()
  return usePreview<T>(
    'analysis',
    request && {
      scope: state.current.scope,
      rev: state.rev,
      market: state.market.revision,
      on: state.today,
      ...request,
    },
    delay,
  )
}
