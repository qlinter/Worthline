import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  BookOpen,
  Calculator,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  Database,
  FolderHeart,
  History,
  Info,
  LayoutDashboard,
  ListChecks,
  Search,
  Tags,
  TrendingUp,
  WalletCards,
  X,
} from 'lucide-react'
import { pageTitles, type Page } from './types'
import { Dialog, useBook } from './shared'
import summaries from '../docs/使用说明.md?guide'

const titles = { ...pageTitles, data: '数据管理与安全', rules: '计算规则详解' }
const icons = {
  overview: LayoutDashboard,
  accounts: WalletCards,
  special: FolderHeart,
  checklist: ClipboardCheck,
  insights: ChartNoAxesCombined,
  history: History,
  activity: ListChecks,
  data: Database,
  markets: TrendingUp,
  rules: Calculator,
}
const basics = '账本、账户、分类与专项'
const concepts = [
  { name: '账本', role: '归属与合并', icon: BookOpen, action: '管理账本', modal: 'books' },
  { name: '账户', role: '余额与数量', icon: WalletCards, action: '查看账户', page: 'accounts' },
  { name: '分类', role: '分组与规则', icon: Tags, action: '管理分类', modal: 'categories' },
  { name: '专项', role: '按分类汇总', icon: FolderHeart, action: '查看专项', page: 'special' },
] as const
const topics = (Object.keys(titles) as (keyof typeof titles)[]).map((key) => ({
  key,
  title: titles[key],
  items: summaries[titles[key]],
  Icon: icons[key],
}))

export function Help({ page, sidebar = false }: { page: Page; sidebar?: boolean }) {
  const [visible, show] = useState(false)
  return (
    <>
      <button
        className={sidebar ? 'sideHelp' : 'icon mobile helpButton'}
        title="使用说明"
        aria-label="使用说明"
        onClick={() => show(true)}
      >
        <CircleHelp size={17} />
        {sidebar && <span>使用说明</span>}
      </button>
      {visible && createPortal(<Guide page={page} close={() => show(false)} />, document.body)}
    </>
  )
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return text
  const value = text.toLowerCase()
  const parts = []
  let start = 0
  for (let i = 0; i < text.length;) {
    const found = words.find((word) => value.startsWith(word, i))
    if (!found) {
      i++
      continue
    }
    parts.push(text.slice(start, i), <mark key={i}>{text.slice(i, i + found.length)}</mark>)
    i += found.length
    start = i
  }
  return (
    <>
      {parts}
      {text.slice(start)}
    </>
  )
}

function Guide({ page, close }: { page: Page; close: () => void }) {
  const { go, open } = useBook()
  const [query, search] = useState('')
  const [concept, select] = useState<(typeof concepts)[number]>()
  const field = useRef<HTMLInputElement>(null)
  const words = query
    .trim()
    .toLowerCase()
    .replaceAll('账库', '主数据')
    .replaceAll('切换账户', '切换用户')
    .replaceAll('登录账户', '登录用户')
    .replaceAll('新建账户', '新建用户')
    .replace(/账户名(?!称)/g, '用户名')
    .split(/\s+/)
    .filter(Boolean)
  const searching = !!words.length
  const results = searching
    ? [{ key: 'basics', title: basics, items: summaries[basics], Icon: BookOpen }, ...topics]
        .map((topic) => ({
          ...topic,
          items: topic.items.filter(({ name, description }) => {
            const entry = (topic.title + name + description).toLowerCase()
            return words.every((word) => entry.includes(word))
          }),
        }))
        .filter((topic) => topic.items.length)
    : topics
  function change(value: string) {
    select(undefined)
    search(value)
  }
  return (
    <Dialog title="使用说明" close={close}>
      <div className="guide">
        <div className="guideSearch">
          <Search size={17} aria-hidden />
          <input
            ref={field}
            type="search"
            placeholder="搜索功能或问题，如「备份」"
            aria-label="搜索使用说明"
            value={query}
            onChange={(e) => change(e.target.value)}
          />
          {!!query && (
            <button
              className="icon"
              aria-label="清空搜索"
              onClick={() => {
                change('')
                field.current?.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
        <div className="guideContent" key={query}>
          {!searching && (
            <>
              <div className="concepts" role="group" aria-label={basics}>
                {concepts.map((item) => (
                  <button
                    key={item.name}
                    aria-expanded={concept === item}
                    onClick={() => select(item === concept ? undefined : item)}
                  >
                    <item.icon size={18} aria-hidden />
                    <b>{item.name}</b>
                    <small>{item.role}</small>
                  </button>
                ))}
              </div>
              {concept && (
                <div className="conceptAnswer">
                  <p>{summaries[basics].find((item) => item.name === concept.name)?.description}</p>
                  <button
                    className="link"
                    onClick={() => {
                      close()
                      if ('modal' in concept) open({ type: concept.modal })
                      else go(concept.page)
                    }}
                  >
                    {concept.action}
                    <ArrowUpRight />
                  </button>
                </div>
              )}
            </>
          )}
          <div className="guideHeading">
            {searching ? (
              <span role="status">
                {results.length
                  ? '找到 ' + results.reduce((n, r) => n + r.items.length, 0) + ' 条说明'
                  : '未找到相关说明'}
              </span>
            ) : (
              <span>功能目录</span>
            )}
          </div>
          {results.map(({ key, title, items, Icon }) => (
            <details
              key={key}
              name={searching ? undefined : 'guide-section'}
              open={searching}
              onToggle={(e) => {
                if (!searching && e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'start' })
              }}
            >
              <summary>
                <Icon aria-hidden size={17} />
                <span>
                  <Highlight text={title} words={words} />
                </span>
                {!searching && key === page && <span className="currentTopic">当前页</span>}
                <small>{items.length} 条</small>
                <ChevronDown size={16} aria-hidden className="guideChevron" />
              </summary>
              <dl>
                {items.map(({ name, description }) => (
                  <div key={name}>
                    <dt>
                      <Highlight text={name} words={words} />
                    </dt>
                    <dd>
                      <Highlight text={description} words={words} />
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
          {!results.length && <p className="noGuide">试试更短的词，例如「分类」「余额」或「汇率」。</p>}
        </div>
      </div>
    </Dialog>
  )
}

export function RuleHint({ name }: { name: string }) {
  const entry = summaries[titles.rules]?.find((item) => item.name === name)
  if (!entry) return null
  const [short, ...more] = entry.description.split('。')
  return (
    <details className="ruleHint" key={name}>
      <summary aria-label={'查看' + name + '说明'}>
        <Info size={14} />
        {short}
      </summary>
      <p>
        {name} · {more.join('。')}
      </p>
    </details>
  )
}
