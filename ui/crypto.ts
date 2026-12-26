import { dollars, qty } from './amounts'

export const presetId = 'crypto-investment'
export const tradeKinds = {
  trade: '普通交易',
  opening: '期初持仓',
  transfer: '钱包互转',
  deposit: '外部转入',
  withdraw: '外部转出',
  reward: '奖励到账',
}
type Amount = string | null
type TradeAmount = { amount: string; source: string; estimated?: boolean }
type Valuations = { USD?: TradeAmount }

export function tradeDollars(value: TradeAmount) {
  return (value.estimated ? '≈ ' : '') + dollars(value.amount)
}

export type JournalRow = {
  on: string
  clock?: string
  sell: string
  sold: string
  buy: string
  bought: string
  path: string
  fee?: string
  feeUnit?: string
  note?: string
  values?: Valuations
}

export type Trade = JournalRow & {
  id: string
  book: string
  kind: keyof typeof tradeKinds
  section: string
  usd: string
  short: boolean
  values: Valuations
}

export type Holding = {
  book: string
  unit: string
  size: string
  actual: Amount
  difference: Amount
  short: boolean
  average: Amount
  price: Amount
  value: Amount
  percent: Amount
  cost: Amount
  realized: Amount
  unrealized: Amount
  source: string
}

type Snapshot = { opening: Amount; net: Amount; invested: Amount; value: Amount; gain: Amount }
export type Portfolio = Snapshot & {
  deposits: Amount
  withdrawals: Amount
  realized: Amount
  unrealized: Amount
  pending: number
  holdings: Holding[]
  distribution: { unit: string; value: string; percent: string }[]
  mismatches: number
  missing: string[]
  stale: string[]
  history: (Snapshot & { on: string })[]
}

export type CryptoSummary = {
  count: number
  estimated: number
  short: number
  view: Pick<
    Portfolio,
    'value' | 'invested' | 'opening' | 'gain' | 'missing' | 'stale' | 'mismatches' | 'pending'
  >
  first: Pick<Holding, 'unit' | 'book'> | null
  holdingCount: number
}

export type Journal = {
  section: string
  estimated: number
  rev: number
  rows: Trade[]
  views: { USD: Portfolio }
  excluded: number
}

export function tradeLabel(row: Pick<Trade, 'kind' | 'sell' | 'sold' | 'buy' | 'bought'>) {
  const quantity = qty(row.bought) + ' ' + row.buy
  if (row.kind === 'opening') return '期初 ' + quantity
  if (row.kind !== 'trade') return tradeKinds[row.kind] + ' ' + quantity
  return qty(row.sold) + ' ' + row.sell + ' → ' + quantity
}
