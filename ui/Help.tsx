import { countLabel, isEnglish, tx } from './i18n'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  CircleHelp,
  FolderHeart,
  Info,
  Search,
  Tags,
  WalletCards,
  X,
} from 'lucide-react'
import { pageIcons } from './Navigation'
import { guideBasics as basics, guideTitles as titles, type Page } from './pages'
import { Dialog, useBook } from './shared'
import chinese from '../docs/使用说明.md?guide'
import english from '../docs/UserGuide.md?guide'

function articles(title: string) {
  return isEnglish() ? english[tx(title)] : chinese[title]
}

const concepts = [
  { name: '账本', role: '归属与合并', icon: BookOpen, action: '管理账本', modal: 'books' },
  { name: '账户', role: '余额与数量', icon: WalletCards, action: '查看账户', page: 'accounts' },
  { name: '分类', role: '分组与规则', icon: Tags, action: '管理分类', modal: 'categories' },
  { name: '专项', role: '分组与跟踪', icon: FolderHeart, action: '查看专项', page: 'special' },
] as const
const allTopics = () =>
  (Object.keys(titles) as (keyof typeof titles)[]).map((key) => ({
    key,
    title: tx(titles[key]),
    items: articles(titles[key]),
    Icon: pageIcons[key],
  }))

export function Help({ page }: { page: Page }) {
  const [visible, show] = useState(false)
  return (
    <>
      <button type="button" title={tx('使用说明')} aria-label={tx('使用说明')} onClick={() => show(true)}>
        <CircleHelp aria-hidden />
        <span>{tx('使用说明')}</span>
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
  const topics = allTopics()
  const results = searching
    ? [{ key: 'basics', title: tx(basics), items: articles(basics), Icon: BookOpen }, ...topics]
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
    <Dialog title={tx('使用说明')} close={close}>
      <div className="guide">
        <div className="guideSearch">
          <Search size={17} aria-hidden />
          <input
            ref={field}
            type="search"
            placeholder={tx('搜索功能或问题，如「备份」')}
            aria-label={tx('搜索使用说明')}
            value={query}
            onChange={(e) => change(e.target.value)}
          />
          {!!query && (
            <button
              className="icon"
              aria-label={tx('清空搜索')}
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
              <div className="concepts" role="group" aria-label={tx(basics)}>
                {concepts.map((item) => (
                  <button
                    key={item.name}
                    aria-expanded={concept === item}
                    onClick={() => select(item === concept ? undefined : item)}
                  >
                    <item.icon size={18} aria-hidden />
                    <b>{tx(item.name)}</b>
                    <small>{tx(item.role)}</small>
                  </button>
                ))}
              </div>
              {concept && (
                <div className="conceptAnswer">
                  <p>{articles(basics).find((item) => item.name === tx(concept.name))?.description}</p>
                  <button
                    className="link"
                    onClick={() => {
                      close()
                      if ('modal' in concept) open({ type: concept.modal })
                      else go(concept.page)
                    }}
                  >
                    {tx(concept.action)}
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
                  ? tx(
                      '找到 {0} 条说明',
                      results.reduce((n, r) => n + r.items.length, 0),
                    )
                  : tx('未找到相关说明')}
              </span>
            ) : (
              <span>{tx('功能目录')}</span>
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
                {!searching && key === page && <span className="currentTopic">{tx('当前页')}</span>}
                <small>
                  {items.length} {countLabel(items.length, '条')}
                </small>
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
          {!results.length && (
            <p className="noGuide">{tx('试试更短的词，例如「分类」「余额」或「汇率」。')}</p>
          )}
        </div>
      </div>
    </Dialog>
  )
}

export function RuleHint({ name }: { name: string }) {
  const entry = articles(titles.rules)?.find((item) => item.name === tx(name))
  if (!entry) return null
  const stop = isEnglish() ? '. ' : '。'
  const [short, ...more] = entry.description.split(stop)
  return (
    <details className="ruleHint" key={name}>
      <summary aria-label={tx('查看{0}说明', entry.name)}>
        <Info size={14} />
        {short}
      </summary>
      <p>
        {entry.name} · {more.join(stop)}
      </p>
    </details>
  )
}
