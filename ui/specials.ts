import { systemLabels } from './displayLabels'
import { Coins, ChartNoAxesCombined, Layers3, Target, WalletCards } from 'lucide-react'
import type { SpecialLink } from './types'

export const kinds = {
  summary: '账户汇总',
  goal: '目标管理',
  budget: '预算与消费',
  returns: '投入与回收',
  crypto: 'Crypto',
}
export const effects = {
  summary: '按分类汇总账户余额。',
  goal: '跟踪阶段进度和缺口。',
  budget: '记录每月预算和消费。',
  returns: '跟踪各项投入与回报。',
  crypto: '记录交易，查看持仓与盈亏。',
}
export const icons = {
  summary: Layers3,
  goal: Target,
  budget: WalletCards,
  returns: ChartNoAxesCombined,
  crypto: Coins,
}
export type Kind = SpecialLink['kind']
export type PrivateToken = { symbol: string; price: string; on?: string; update?: boolean }
export type Section = SpecialLink & {
  note?: string
  tokens?: PrivateToken[]
  trades?: number
  tradeBooks?: Record<string, number>
  labels: Record<string, string>
  hidden: string[]
  extras: { label: string; value: string }[]
}
export type Metrics = Pick<Section, 'labels' | 'hidden'>
export type SpecialCatalog = {
  sections: Section[]
  fields: Record<Kind, Record<string, string>>
  rev: number
}
export const fieldMetrics = (section: Section, defaults: Record<string, string>): Metrics => ({
  labels: { ...systemLabels(defaults), ...section.labels },
  hidden: section.hidden,
})
