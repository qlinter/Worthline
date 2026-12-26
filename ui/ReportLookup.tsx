import { cash, percentText } from './amounts'
import { FlatAction } from './FlatAction'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AccountFocus } from './types'
import { ChevronDown, ListFilter, X, Pencil } from 'lucide-react'
import { signedCash, useBook, usePagination } from './shared'
import { fieldActions, matchesSource, reportSources, type Source, type SourceRow } from './reportSources'

export function IssueActions({
  id,
  focus,
  quotes,
  transit,
}: {
  id: string
  focus?: AccountFocus
  quotes?: string[]
  transit?: boolean
}) {
  const { state, open } = useBook()
  return (
    <>
      {transit ? (
        <small>在途</small>
      ) : (
        (!quotes?.length || focus) &&
        (focus ? (
          <button className="link" onClick={() => open({ type: 'position', id, focus })}>
            {fieldActions[focus]}
          </button>
        ) : (
          <FlatAction icon={Pencil} label="核对账户" onClick={() => open({ type: 'position', id })} />
        ))
      )}
      {quotes?.map((symbol) => (
        <button
          className="link"
          key={symbol}
          onClick={() => open({ type: 'price', symbol, quote: state.current.prices[symbol] })}
        >
          {symbol} 报价
        </button>
      ))}
    </>
  )
}

export function SourceItem({ row, showAmount }: { row: SourceRow; showAmount: boolean }) {
  const { state, open } = useBook()
  const { item, focus, note, quotes } = row
  let name: string, context: string, amount: string
  let action: ReactNode
  if ('sign' in item) {
    name = item.name
    const institution = state.analysis.institutions[item.id]
    context = [
      state.bookNames[item.book],
      item.categoryLabel || item.category,
      item.unit,
      institution !== '未填机构' && institution,
      item.network,
    ]
      .filter(Boolean)
      .join(' · ')
    amount = row.amount !== undefined ? cash(row.amount) : item.cny === null ? '缺价' : signedCash(item)
    action =
      row.inspect && !item.transit ? (
        <button className="link" onClick={() => open({ type: 'detail', id: item.id })}>
          查看账户
        </button>
      ) : (
        <IssueActions id={item.id} focus={focus} quotes={quotes} transit={item.transit} />
      )
  } else if ('income' in item) {
    name = item.name
    context = state.bookNames[item.book || 'main'] + ' · ' + (item.income ? '收入计划' : '支出计划')
    amount = cash(row.amount ?? (item.income ? '' : '-') + item.amount, true)
    action = (
      <button className="link" onClick={() => open({ type: 'payment', plan: item })}>
        编辑计划
      </button>
    )
  } else {
    name = item.on + ' 月报'
    context = state.bookNames[item.scope] + ' · 第 ' + item.version + ' 版'
    amount = cash(item.net)
    action = (
      <button className="link" onClick={() => open({ type: 'snapshot', id: item.id })}>
        查看月报
      </button>
    )
  }
  return (
    <div className="sourceItem">
      <div>
        <b>{name}</b>
        <small>
          {context}
          {note && ' · ' + note}
        </small>
      </div>
      {showAmount && <strong>{amount}</strong>}
      <div className="sourceActions">{action}</div>
    </div>
  )
}

function Entries({ source, showAmount }: { source: Source; showAmount: boolean }) {
  const { items, controls } = usePagination(source.rows, 6)
  return (
    <>
      {items.map((row, i) => (
        <SourceItem key={row.item.id + '-' + i} row={row} showAmount={showAmount} />
      ))}
      {controls}
    </>
  )
}

// Only predefined metric names get controls. Never interpret instructions,
// account identifiers, links or markup in provider output.
const terms =
  /(未填机构|机构未填|未填写机构|机构缺失|未填托管方式|未填保管位置|未填网络|未填到期日|缺少到期日|赎回天数未确认|未确认收回|本月未核对|延迟报价涉及资产|报价延迟|延迟报价|缺少报价|缺价|查重提醒|疑似重复|重复账户|环比提醒|流动性提醒|到期提醒|单位提醒|核对提醒|最大单一账户|前三大账户|最大已知机构|即时资金|短期可赎回|需出售或赎回|受限或在途|非流动资产|待复核月报|使用延迟报价的月报|最近月报|(?:30|90)\s*天(?:待核款项|到期收支|内?可用))/g
const primary = ['未填机构', '本月未核对', '缺价', '报价延迟', '30 天待核款项', '90 天待核款项', '待复核月报']

export function ReportLookup({
  showAmount = true,
  months,
  initial = '',
  children,
}: {
  showAmount?: boolean
  months?: number
  initial?: string
  children?: (link: (text: string) => ReactNode) => ReactNode
}) {
  const { state } = useBook()
  const groups = useMemo(() => reportSources(state, months), [state, months])
  const [selected, select] = useState(initial)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (initial) panel.current?.scrollIntoView({ block: 'start' })
  }, [initial])
  const active = groups.find((g) => g.label === selected)
  const populated = groups.filter((g) => g.rows.length)
  const shortcuts = primary
    .map((name) => populated.find((g) => g.label === name))
    .filter((g): g is Source => !!g)
    .slice(0, 2)
  const others = populated.filter((g) => !shortcuts.includes(g))
  const sections = [...new Set(others.map((g) => g.section))]
  function link(text: string) {
    return text.split(terms).map((s, i) => {
      if (i % 2 === 0) return s
      const key = s.replace(/^(\d+)\s*天/, '$1 天')
      const g = populated.find((g) => matchesSource(g, key))
      return g ? (
        <button
          key={i}
          className="sourceLink"
          aria-label={'定位' + g.label}
          onClick={() => {
            select(g.label)
            panel.current?.focus({ preventScroll: true })
            panel.current?.scrollIntoView({ block: 'start' })
          }}
        >
          {s}
        </button>
      ) : (
        s
      )
    })
  }
  return (
    <>
      {(!!populated.length || !!selected) && (
        <div className="reportLookup" role="region" aria-label="定位明细" ref={panel} tabIndex={-1}>
          <div className="sourceTools">
            <b>
              <ListFilter size={16} aria-hidden />
              定位明细
            </b>
            {shortcuts.map((g) => (
              <button
                key={g.label}
                aria-expanded={g.label === selected}
                onClick={() => select(g.label === selected ? '' : g.label)}
              >
                {g.label} · {g.rows.length} 项{g.percent && ' · ' + percentText(g.percent)}
                <ChevronDown size={14} aria-hidden />
              </button>
            ))}
            {!!others.length && (
              <select
                aria-label="更多明细"
                value={others.some((g) => g.label === selected) ? selected : ''}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">更多明细</option>
                {sections.map((section) => (
                  <optgroup key={section} label={section}>
                    {others
                      .filter((g) => g.section === section)
                      .map((g) => (
                        <option key={g.label} value={g.label}>
                          {g.label} · {g.rows.length}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
          {selected && (
            <div className="sourceList">
              <div className="sourceHeader">
                <b role="status">
                  {selected}
                  {active?.rows.length ? ' · ' + active.rows.length + ' 项' : ' · 暂无匹配项'}
                </b>
                <span>
                  当前账本 · {state.bookNames[state.current.scope]}
                  {showAmount &&
                    !!active?.rows.length &&
                    active.total !== undefined &&
                    ' · 合计 ' + cash(active.total)}
                  {active?.percent &&
                    !shortcuts.includes(active) &&
                    ' · 占资产 ' + percentText(active.percent)}
                </span>
                <button className="icon" aria-label="收起明细" onClick={() => select('')}>
                  <X size={15} />
                </button>
              </div>
              {active && <Entries key={selected} source={active} showAmount={showAmount} />}
            </div>
          )}
        </div>
      )}
      {children?.(link)}
    </>
  )
}
