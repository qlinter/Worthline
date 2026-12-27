// Plain data shared with Vite and the offline browser tests. No React dependencies here.
export const pageTitles = {
  overview: '总览',
  accounts: '账户与资产',
  special: '专项资产',
  payments: '资金安排',
  checklist: '月度对账',
  insights: '资产分析',
  history: '历史分析',
  activity: '重大资产变动',
  ai: 'AI 分析',
  data: '数据管理',
  markets: '行情中心',
  currencies: '币种管理',
} as const
export type Page = keyof typeof pageTitles

export const analysisPages: readonly Page[] = ['checklist', 'insights', 'history', 'activity', 'ai']
export type Section = {
  page: Page
  label: string
  tabs?: readonly Page[]
}

export const sections: Section[] = [
  { page: 'overview', label: pageTitles.overview },
  { page: 'accounts', label: pageTitles.accounts },
  { page: 'special', label: pageTitles.special },
  { page: 'payments', label: pageTitles.payments },
  { page: 'checklist', label: '盘点与分析', tabs: analysisPages },
  { page: 'data', label: '数据与行情', tabs: ['data', 'markets', 'currencies'] },
]

export const guideBasics = '账本、账户、分类与专项'
export const guideTitles = { ...pageTitles, data: '数据管理与安全', rules: '计算规则详解' } as const
