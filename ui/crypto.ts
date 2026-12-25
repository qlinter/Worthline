import { qty } from './amounts'

export const presetId = 'crypto-investment'
export const tradeKinds = {
  trade: '普通交易',
  opening: '期初持仓',
  transfer: '钱包互转',
  deposit: '外部转入',
  withdraw: '外部转出',
  reward: '奖励到账',
}
export const currencies = { CNY: '人民币', USD: '美元' }
export type Base = keyof typeof currencies
export type Amount = string | null
export type Valuations = Partial<Record<Base, { amount: string; source: string }>>
export type JournalRow = {
  on: string
  clock?: string
  sell: string
  sold: string
  buy: string
  bought: string
  path: string
  order: number
  sheet?: string
  line?: number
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
  cny: string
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
  cost: Amount
  realized: Amount
  unrealized: Amount
  source: string
}

export type Snapshot = { opening: Amount; net: Amount; value: Amount; gain: Amount }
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

export type Journal = {
  section: string
  rev: number
  rows: Trade[]
  views: Record<Base, Portfolio>
  excluded: number
}

export function tradeLabel(row: Trade) {
  const quantity = qty(row.bought) + ' ' + row.buy
  if (row.kind === 'opening') return '期初 ' + quantity
  if (row.kind === 'transfer') return '钱包互转 ' + quantity
  if (row.kind !== 'trade') return tradeKinds[row.kind] + ' ' + quantity
  return qty(row.sold) + ' ' + row.sell + ' → ' + quantity
}
