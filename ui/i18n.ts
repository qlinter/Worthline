import { useLayoutEffect, useSyncExternalStore } from 'react'
import { english } from './english'
import { preferenceEvents, readPreference, savePreference } from './preferences'

type Language = 'zh' | 'en'
const key = 'worthline.language'
const { subscribe, notify } = preferenceEvents()
const system: Language = typeof navigator === 'undefined' || /^zh\b/i.test(navigator.language) ? 'zh' : 'en'

const stored = readPreference(key)
const saved = stored === 'zh' || stored === 'en' ? stored : null
let current: Language = saved ?? system
let initialized = !!saved
export const language = () => current
export const isEnglish = () => current === 'en'
export const locale = () => (isEnglish() ? 'en-US' : 'zh-CN')

// Inflect system labels before substituting any user-supplied values.
const singular: Record<string, string> = {
  accounts: 'account',
  'linked accounts': 'linked account',
  'books ·': 'book ·',
  books: 'book',
  items: 'item',
  entries: 'entry',
  currencies: 'currency',
  days: 'day',
  months: 'month',
  reports: 'report',
  holdings: 'holding',
  alerts: 'alert',
  topics: 'topic',
  rows: 'row',
  files: 'file',
  versions: 'version',
  categories: 'category',
  'monthly reports': 'monthly report',
  'accounts, counted in their original books on consolidation':
    'account, counted in its original book on consolidation',
}
export function countLabel(n: number, key: string) {
  const s = tx(key)
  return isEnglish() && n === 1 ? (singular[s] ?? s) : s
}

// Only UI text and known system labels go through this function.
// Values are interpolated after lookup, never recursively translated.
export function tx(key: string, ...values: unknown[]): string {
  let label = isEnglish() && Object.hasOwn(english, key) ? english[key] : key
  if (isEnglish() && values.length)
    label = label.replace(
      /\{(\d+)\} (monthly reports|accounts|items|entries|holdings|days|months|books|reports|categories|alerts)\b/g,
      (match, i, word) =>
        Number(values[Number(i)]) === 1 ? '{' + i + '} ' + (singular[word] ?? word) : match,
    )
  return values.length ? label.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)] ?? '')) : label
}

function paint() {
  document.documentElement.lang = isEnglish() ? 'en' : 'zh-CN'
  document.title = isEnglish() ? 'Worthline · Personal Finance' : 'Worthline · 个人财务'
  notify()
}

export function setLanguage(value: Language) {
  current = value
  initialized = true
  savePreference(key, current)
  paint()
}
if (typeof window !== 'undefined') {
  paint()
  window.addEventListener('storage', (event) => {
    if (event.key === key && (event.newValue === 'zh' || event.newValue === 'en')) {
      initialized = true
      current = event.newValue
      paint()
    }
  })
}
export function useLanguage(existing?: boolean) {
  const lang = useSyncExternalStore(subscribe, language)
  useLayoutEffect(() => {
    if (!initialized && existing !== undefined) setLanguage(existing ? 'zh' : system)
  }, [existing])
  return lang
}

// Use only for system messages, check results and quote provenance. User notes,
// institutional names and manually entered sources must be shown as written.
const notices: [RegExp, string][] = [
  [/^缺少 (.+) 报价$/, '缺少 {0} 报价'],
  [/^名称提示 (.+)，当前单位 (.+)，请核实$/, '名称提示 {0}，当前单位 {1}，请核实'],
  [/^已至少 45 天未核对，最近一次为 (.+)$/, '已至少 45 天未核对，最近一次为 {0}'],
  [/^(\S+) 已补取 (\d+)\/(\d+) 个品种$/, '{0} 已补取 {1}/{2} 个品种'],
  [/^(.+) 新报价早于本地记录，保留已有报价$/, '{0} 新报价早于本地记录，保留已有报价'],
  [/^(.+) 价格跳变，沿用上次可信值$/, '{0} 价格跳变，沿用上次可信值'],
  [/^(.+) 价格跳变，已跳过$/, '{0} 价格跳变，已跳过'],
  [/^(.+) 暂停重试$/, '{0} 暂停重试'],
  [/^本次无报价 (.+)$/, '本次无报价 {0}'],
]
export function notice(text?: string) {
  if (!text || !isEnglish()) return text || ''
  return text
    .split(' · ')
    .map((part) => {
      for (const [pattern, key] of notices) {
        const hit = pattern.exec(part)
        if (hit) return tx(key, ...hit.slice(1).map((x) => tx(x).replaceAll('、', ', ')))
      }
      return tx(part).replace(
        /^(中国银行|欧洲央行|现汇买卖中间值|模拟行情|手动|专项手填|表格|当前账户)(?=[ !])/,
        (s) => tx(s),
      )
    })
    .join(' · ')
}
