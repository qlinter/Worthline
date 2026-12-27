import { isEnglish, tx } from './i18n'
import type { BookNames, OptionMap, State } from './types'

const defaultBooks: BookNames = { main: '个人', edu: '教育基金', family: '合并' }
const portfolios: Record<string, string> = { education: '教育基金', cards: '球星卡', stores: '门店权益' }

export function bookName(id: string, name?: string) {
  const fallback = defaultBooks[id] || '其他账本'
  return !name || name === fallback ? tx(fallback) : name
}
export function portfolioName(row: { id: string; name: string }) {
  return row.name === portfolios[row.id] ? tx(row.name) : row.name
}

export const systemLabels = (items: Record<string, string>) =>
  Object.fromEntries(Object.entries(items).map(([key, v]) => [key, tx(v)]))

export const systemChoices = (items: readonly string[]) => Object.fromEntries(items.map((id) => [id, tx(id)]))

export function groupLabel(state: State, dim: string, name: string, key?: string) {
  if (dim === '地区') return name.replace(/ · 未细分$/, tx(' · 未细分'))
  if (dim === '资金限制')
    return key === '教育基金' && name === '教育基金' ? tx(name) : key && key === name ? tx(name) : name
  if (dim === '托管方式' || dim === 'custody')
    return name === '未填方式' ? tx(name) : state.custodyOptions[name]?.name === tx(name) ? tx(name) : name
  if (dim === '流动性' || dim === 'liquidity') return tx(name)
  if (dim === '数字币种' && name.startsWith('合并估值 · ')) return tx('合并估值 · {0}', name.slice(7))
  if (['未填网络', '未填位置', '未填机构'].includes(name)) return tx(name)
  return name
}

// Match the dropdowns in the English workbook. Preserve a user-defined
// "Cash" and qualify the translated built-in if both exist.
function distinctLabels(items: BookNames, localize: (id: string, value: string) => string) {
  const occupied = new Set(Object.values(items).map((v) => v.toLowerCase()))
  return Object.fromEntries(
    Object.entries(items).map(([id, raw]) => {
      let name = localize(id, raw)
      if (name.toLowerCase() !== raw.toLowerCase()) {
        while (occupied.has(name.toLowerCase())) name += ' [default]'
        occupied.add(name.toLowerCase())
      }
      return [id, name]
    }),
  )
}

// Active labels are separate from the raw keys submitted by forms. In
// particular, a custom category named like a system label keeps its own name.
export function displayState(state: State) {
  if (!isEnglish()) return state
  const books = (items: BookNames) => distinctLabels(items, bookName)
  const options = (items: OptionMap) => {
    const names = distinctLabels(
      Object.fromEntries(Object.entries(items).map(([key, item]) => [key, item.name])),
      (key, name) => (key === name ? tx(key) : name),
    )
    return Object.fromEntries(
      Object.entries(items).map(([key, item]) => [
        key,
        names[key] === item.name ? item : { ...item, name: names[key], originalName: item.name },
      ]),
    )
  }
  const rules = (kind: 'category' | 'use') =>
    Object.fromEntries(
      Object.entries(state.ruleNames[kind]).map(([key, name]) => [
        key,
        name === state.ruleDefaults[kind][key] ? tx(name) : name,
      ]),
    )
  return {
    ...state,
    scopes: books(state.scopes),
    owners: books(state.owners),
    bookNames: books(state.bookNames),
    specialLinks: state.specialLinks.map((row) => ({ ...row, name: portfolioName(row) })),
    categoryOptions: options(state.categoryOptions),
    custodyOptions: options(state.custodyOptions),
    useOptions: options(state.useOptions),
    ruleNames: { category: rules('category'), use: rules('use') },
  }
}
