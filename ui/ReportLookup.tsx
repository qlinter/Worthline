import { countLabel, tx } from './i18n'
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
        <small>{tx('在途')}</small>
      ) : (
        (!quotes?.length || focus) &&
        (focus ? (
          <button className="link" onClick={() => open({ type: 'position', id, focus })}>
            {tx(fieldActions[focus])}
          </button>
        ) : (
          <FlatAction icon={Pencil} label={tx('核对账户')} onClick={() => open({ type: 'position', id })} />
        ))
      )}
      {quotes?.map((symbol) => (
        <button
          className="link"
          key={symbol}
          onClick={() => open({ type: 'price', symbol, quote: state.current.prices[symbol] })}
        >
          {symbol} {tx('报价')}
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
      item.categoryLabel || tx(item.category),
      item.unit,
      institution !== '未填机构' && institution,
      item.network,
    ]
      .filter(Boolean)
      .join(' · ')
    amount = row.amount !== undefined ? cash(row.amount) : item.cny === null ? tx('缺价') : signedCash(item)
    action =
      row.inspect && !item.transit ? (
        <button className="link" onClick={() => open({ type: 'detail', id: item.id })}>
          {tx('查看账户')}
        </button>
      ) : (
        <IssueActions id={item.id} focus={focus} quotes={quotes} transit={item.transit} />
      )
  } else if ('income' in item) {
    name = item.name
    context = state.bookNames[item.book || 'main'] + ' · ' + tx(item.income ? '收入计划' : '支出计划')
    amount = cash(row.amount ?? (item.income ? '' : '-') + item.amount, true)
    action = (
      <button className="link" onClick={() => open({ type: 'payment', plan: item })}>
        {tx('编辑计划')}
      </button>
    )
  } else {
    name = tx('{0} 月报', item.on)
    context = tx('{0} · 第 {1} 版', state.bookNames[item.scope], item.version)
    amount = cash(item.net)
    action = (
      <button className="link" onClick={() => open({ type: 'snapshot', id: item.id })}>
        {tx('查看月报')}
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
  const english = new Map<string, Source>()
  for (const group of populated) {
    for (const k of [group.label, ...(group.aliases || [])]) {
      const term = tx(k)
      if (term !== k) english.set(term.toLowerCase(), group)
    }
  }
  // Build matches solely from the fixed interface vocabulary. Never compile provider text.
  const words = [...english.keys()]
    .sort((a, b) => b.length - a.length)
    .map((x) => x.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))
  const links = words.length
    ? new RegExp('(' + terms.source.slice(1, -1) + '|\\b(?:' + words.join('|') + ')\\b)', 'gi')
    : terms
  function link(text: string) {
    return text.split(links).map((s, i) => {
      if (i % 2 === 0) return s
      const key = s.replace(/^(\d+)\s*天/, '$1 天')
      const g = english.get(key.toLowerCase()) ?? populated.find((g) => matchesSource(g, key))
      return g ? (
        <button
          key={i}
          className="sourceLink"
          aria-label={tx('定位{0}', tx(g.label))}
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
        <div className="reportLookup" role="region" aria-label={tx('定位明细')} ref={panel} tabIndex={-1}>
          <div className="sourceTools">
            <b>
              <ListFilter size={16} aria-hidden />
              {tx('定位明细')}
            </b>
            {shortcuts.map((g) => (
              <button
                key={g.label}
                aria-expanded={g.label === selected}
                onClick={() => select(g.label === selected ? '' : g.label)}
              >
                {tx(g.label)} · {g.rows.length} {countLabel(g.rows.length, '项')}
                {g.percent && ' · ' + percentText(g.percent)}
                <ChevronDown size={14} aria-hidden />
              </button>
            ))}
            {!!others.length && (
              <select
                aria-label={tx('更多明细')}
                value={others.some((g) => g.label === selected) ? selected : ''}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">{tx('更多明细')}</option>
                {sections.map((section) => (
                  <optgroup key={section} label={tx(section)}>
                    {others
                      .filter((g) => g.section === section)
                      .map((g) => (
                        <option key={g.label} value={g.label}>
                          {tx(g.label)} · {g.rows.length}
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
                  {tx(selected)}
                  {active?.rows.length ? tx(' · {0} 项', active.rows.length) : tx(' · 暂无匹配项')}
                </b>
                <span>
                  {tx('当前账本 ·')} {state.bookNames[state.current.scope]}
                  {showAmount &&
                    !!active?.rows.length &&
                    active.total !== undefined &&
                    tx(' · 合计 {0}', cash(active.total))}
                  {active?.percent &&
                    !shortcuts.includes(active) &&
                    tx(' · 占资产 {0}', percentText(active.percent))}
                </span>
                <button className="icon" aria-label={tx('收起明细')} onClick={() => select('')}>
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
