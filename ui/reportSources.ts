import { notice, tx } from './i18n'
import { recentMonths } from './reports'
import type { AccountFocus, Line, PendingCash, Plan, Report, State } from './types'

// These links are built only from the current local view. Neither the names nor
// the links become part of the model request, answer text or copied report.
export type SourceRow = {
  item: Line | Plan | Report
  note?: string
  focus?: AccountFocus
  quotes?: string[]
  amount?: string
  inspect?: boolean
}
export type Source = {
  section: string
  label: string
  rows: SourceRow[]
  aliases?: string[]
  percent?: string
  total?: string
}

export const fieldActions: Record<AccountFocus, string> = {
  category: '核对分类',
  use: '核对限制',
  unit: '核对单位',
  institution: '补填机构',
  custody: '补填托管方式',
  area: '补填地区',
  wallet: '补填位置',
  network: '补填网络',
  due: '补填到期日',
  certain: '核对应收',
  redeemDays: '补填赎回天数',
}

const blanks: { dim: string; name: string; focus: AccountFocus; label?: string }[] = [
  { dim: '机构', name: '未填机构', focus: 'institution' },
  { dim: '托管方式', name: '未填方式', label: '未填托管方式', focus: 'custody' },
  { dim: '保管位置', name: '未填位置', label: '未填保管位置', focus: 'wallet' },
  { dim: '网络', name: '未填网络', focus: 'network' },
]

export function missingField(dim: string, name: string) {
  if (dim === '地区' && name.endsWith(' · 未细分')) return 'area'
  return blanks.find((b) => dim === b.dim && name === b.name)?.focus
}

function rule(state: State, p: Line) {
  return p.calcRule || state.categoryRules[p.category]
}

function cashFocus(state: State, p: Line): AccountFocus | undefined {
  if (!p.due) return 'due'
  if (rule(state, p) === '应收' && !p.certain) return 'certain'
}

export function pendingRow(state: State, p: Line, pending: PendingCash): SourceRow {
  return {
    item: p,
    focus: cashFocus(state, p),
    quotes: p.missing,
    note: [pending.due, ...pending.reasons.map((reason) => tx(reason))].filter(Boolean).join(' · '),
  }
}

export function hasAssetValue(p: Line) {
  return p.sign > 0 && Number(p.cny ?? p.value) !== 0
}

function byValue(a: Line, b: Line) {
  return Number(b.cny) - Number(a.cny)
}

export function accountSources(state: State): Source[] {
  const { current: view, analysis } = state
  const lines = view.lines
  const index = new Map(lines.map((p) => [p.id, p]))
  // An unpriced holding still needs attention. A debt or zero row contributes
  // nothing to the AI report's asset percentages, even if listed in a bucket.
  const assets = lines.filter(hasAssetValue).sort(byValue)
  const active = lines.filter((p) => !p.transit && Number(p.value) !== 0)
  const sources: Source[] = blanks.map(({ dim, name, label, focus }) => {
    const bucket = analysis.groups[dim]?.find((g) => g.name === name)
    const ids = new Set(bucket?.ids)
    return {
      section: '资产资料',
      label: label || name,
      aliases: label
        ? [name]
        : focus === 'institution'
          ? ['机构未填', '未填写机构', '未填机构的资产', '未填机构资产', '机构缺失', '未填机构占资产']
          : [],
      percent: dim === '机构' && !view.missing.length ? bucket?.percent : undefined,
      total: !bucket?.missing ? bucket?.amount : undefined,
      rows: assets
        .filter((p) => ids.has(p.id))
        .map((item) => ({
          item,
          focus,
          note:
            focus === 'institution' && item.institution
              ? tx('原填「{0}」未识别为机构', item.institution)
              : undefined,
        })),
    }
  })
  sources.push(
    {
      section: '资产资料',
      label: '地区未细分',
      aliases: ['未细分', '未填地区'],
      rows: assets.filter((p) => !p.area).map((item) => ({ item, focus: 'area', note: item.region })),
    },
    {
      section: '账户核对',
      label: '本月未核对',
      aliases: ['未核对', '本月待核'],
      rows: lines
        .filter((p) => !p.transit && p.checked.slice(0, 7) !== view.on.slice(0, 7))
        .map((item) => ({ item, note: tx('上次核对 {0}', item.checked) })),
    },
    {
      section: '账户核对',
      label: '未填到期日',
      aliases: ['缺少到期日'],
      rows: active
        .filter((p) => !p.due && ['借款', '定存', '应收'].includes(rule(state, p)))
        .map((item) => ({ item, focus: 'due' })),
    },
    {
      section: '账户核对',
      label: '未确认收回',
      aliases: ['应收待确认'],
      rows: active
        .filter((p) => rule(state, p) === '应收' && !p.certain)
        .map((item) => ({ item, focus: 'certain', note: item.due || tx('未填到期日') })),
    },
    {
      section: '账户核对',
      label: '赎回天数未确认',
      aliases: ['未填赎回天数'],
      rows: active
        .filter((p) => rule(state, p) === '理财' && !p.redeemDays && !p.redeemConfirmed)
        .map((item) => ({ item, focus: 'redeemDays' })),
    },
    {
      section: '行情',
      label: '缺价',
      aliases: ['缺少报价', '缺失报价'],
      rows: lines.filter((p) => p.missing.length).map((item) => ({ item, quotes: item.missing })),
    },
    {
      section: '行情',
      label: '报价延迟',
      aliases: ['已延迟', '延迟报价'],
      rows: lines.filter((p) => p.stale.length).map((item) => ({ item, quotes: item.stale })),
    },
    {
      section: '行情',
      label: '延迟报价涉及资产',
      rows: assets.filter((p) => p.stale.length).map((item) => ({ item, quotes: item.stale })),
    },
  )
  const checks = new Map<string, SourceRow[]>()
  for (const c of analysis.checks) {
    const item = index.get(c.id)
    if (!item) continue
    const rows = checks.get(c.kind) ?? []
    rows.push({ item, note: notice(c.reason), quotes: c.quotes, focus: c.focus })
    checks.set(c.kind, rows)
  }
  for (const [kind, rows] of checks)
    sources.push({
      section: '数据检查',
      label: kind + '提醒',
      rows,
      aliases: kind === '查重' ? ['疑似重复', '重复账户'] : [],
    })
  return sources
}

export function matchesSource(s: Source, term: string) {
  return [s.label, ...(s.aliases ?? [])].some((text) => text === term || tx(text).toLowerCase() === term)
}

export function reportSources(state: State, months?: number): Source[] {
  const sources = accountSources(state)
  const { current: view, analysis } = state
  const index = new Map(view.lines.map((p) => [p.id, p]))
  const plans = new Map(state.plans.map((p) => [p.id, p]))
  const holdings = view.lines.filter((p) => p.sign > 0 && Number(p.cny) > 0).sort(byValue)
  const largest = analysis.groups['机构']?.find((b) => b.name !== '未填机构' && +b.percent > 0)
  const biggest = new Set(largest?.ids)
  sources.push(
    {
      section: '资产分布',
      label: '最大单一账户',
      rows: holdings.slice(0, 1).map((item) => ({ item, inspect: true })),
    },
    {
      section: '资产分布',
      label: '前三大账户',
      aliases: ['前三大资产'],
      rows: holdings.slice(0, 3).map((item) => ({ item, inspect: true })),
    },
    {
      section: '资产分布',
      label: '最大已知机构',
      aliases: ['最大机构'],
      percent: largest?.percent,
      total: largest?.amount,
      rows: holdings.filter((p) => biggest.has(p.id)).map((item) => ({ item, inspect: true })),
    },
    {
      section: '资产分布',
      label: '自由现金',
      total: view.cash,
      rows: holdings.filter((p) => +p.free > 0).map((item) => ({ item, amount: item.free, inspect: true })),
    },
  )
  for (const group of analysis.groups['流动性'] || []) {
    const ids = new Set(group.ids)
    sources.push({
      section: '流动性',
      label: group.name,
      total: group.amount,
      rows: holdings.filter((p) => ids.has(p.id)).map((item) => ({ item, inspect: true })),
    })
  }
  if (view.scope !== 'edu') {
    for (const flow of state.liquidity) {
      const section = flow.days + ' 天资金安排'
      const pending: SourceRow[] = []
      const due: SourceRow[] = []
      for (const r of flow.pending) {
        const account = r.position && index.get(r.position)
        const plan = r.planId && plans.get(r.planId)
        if (account) pending.push(pendingRow(state, account, r))
        else if (plan)
          pending.push({ item: plan, note: [r.due, ...r.reasons.map((reason) => tx(reason))].join(' · ') })
      }
      for (const r of flow.schedule) {
        const item = (r.position && index.get(r.position)) || (r.planId && plans.get(r.planId))
        if (item) due.push({ item, note: r.due + (r.due < view.on ? tx(' · 逾期') : ''), amount: r.cny })
      }
      const available: SourceRow[] = []
      for (const part of analysis.availableParts) {
        const item = index.get(part.id)
        if (item && part.wait <= flow.days)
          available.push({
            item,
            inspect: true,
            amount: part.amount,
            note: part.wait ? tx('{0} 天后可用', part.wait) : tx('当日可用'),
          })
      }
      sources.push(
        { section, label: flow.days + ' 天待核款项', rows: pending },
        { section, label: flow.days + ' 天到期收支', rows: due },
        {
          section,
          label: flow.days + ' 天可用',
          rows: available,
          total: analysis.available[flow.days],
          aliases: [flow.days + ' 天内可用'],
        },
      )
    }
  }
  const reports = recentMonths(state, months).map((item) => ({
    item,
    note: [item.review ? tx('待复核') : '', item.delayedQuotes ? tx('使用延迟报价') : '']
      .filter(Boolean)
      .join(' · '),
  }))
  sources.push(
    { section: '月报复盘', label: '待复核月报', rows: reports.filter((r) => r.item.review) },
    { section: '月报复盘', label: '使用延迟报价的月报', rows: reports.filter((r) => r.item.delayedQuotes) },
    { section: '月报复盘', label: '最近月报', rows: reports },
  )
  return sources
}
