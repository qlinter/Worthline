import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, CircleHelp, Search, Info } from 'lucide-react'
import { pageTitles, type Page } from './types'
import { Dialog } from './shared'
import summaries from '../docs/使用说明.md?guide'

const titles = { ...pageTitles, data: '数据管理与安全', rules: '计算规则详解' }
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

function Guide({ page, close }: { page: Page; close: () => void }) {
  const [query, search] = useState('')
  const keyword = query.trim().toLowerCase().replaceAll('账库', '主数据')
  const order = [page, ...(Object.keys(titles) as (Page | 'rules')[]).filter((key) => key !== page)]
  const results = order
    .map((key) => {
      const title = titles[key]
      const items = summaries[title] ?? []
      return {
        key,
        title,
        items: items.filter(({ name, description }) =>
          (title + name + description).toLowerCase().includes(keyword),
        ),
      }
    })
    .filter((topic) => topic.items.length)
  return (
    <Dialog title="使用说明" close={close}>
      <div className="guide">
        <label className="guideSearch">
          <Search size={16} />
          <input
            type="search"
            placeholder="搜索功能或关键词"
            aria-label="搜索使用说明"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div key={keyword}>
          {results.map(({ key, title, items }) => (
            <details key={key} open={!!keyword || key === page}>
              <summary>
                {title}
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <dl>
                {items.map(({ name, description }) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{description}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
          {!results.length && <p role="status">未找到相关说明</p>}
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
