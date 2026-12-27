import { tx } from './i18n'
import { cash, sumValues } from './amounts'
import { useState } from 'react'
import { ChevronRight, ChevronDown, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import type { AccountFocus, ChangeDetail, Line } from './types'
import { MoveButtons, previousMonthEnd, monthEnd, UnitAmount, useBook, tone, Note } from './shared'
import { useResource } from './useResource'

type Year = { on: string; rows: Record<string, ChangeDetail> }

function Reference({
  on,
  item,
  pending,
  error,
}: {
  on: string
  item?: ChangeDetail
  pending?: boolean
  error?: boolean
}) {
  const known = item && item.before !== null
  return (
    <div className="treeReference" title={known ? tx('余额核对日 {0}', item.previousChecked) : undefined}>
      <time dateTime={on}>{on}</time>
      <span>{known ? cash(item.beforeCny) : '—'}</span>
      <small className={item?.delta ? tone(item.delta) : ''}>
        {error
          ? tx('读取失败')
          : pending
            ? tx('读取中…')
            : !known
              ? tx('无记录')
              : item.delta === null
                ? tx('缺价')
                : tx('变化 {0}', cash(item.delta, true))}
        {known && item.delayed && <em> {tx('· 延迟')}</em>}
      </small>
    </div>
  )
}

export function AccountTree({
  list,
  matches,
}: {
  list: Line[]
  matches?: Map<string, AccountFocus | undefined>
}) {
  const { state, scope, open } = useBook()
  const { changes, tree, institutions } = state.analysis
  const month = previousMonthEnd(state.today)
  const year = monthEnd(state.today, 12)
  const query = new URLSearchParams({
    scope,
    on: state.today,
    rev: String(state.rev),
    market: String(state.market.revision),
  })
  const { data: annual, error } = useResource<Year>('tree-year?' + query)
  function branch(p: Line) {
    const category =
      p.sign < 0
        ? '负债'
        : ['现金', '活期', '定存', '理财'].includes(p.category)
          ? '银行及支付'
          : p.categoryLabel || p.category
    return [category, p.region, institutions[p.id]]
  }
  function path(p: Line, depth: number) {
    return JSON.stringify(branch(p).slice(0, depth + 1))
  }
  const [expanded, setExpanded] = useState(() => new Set<string>())
  const [hide, zero] = useState(false)
  const ids = new Set(state.current.lines.filter((p) => !p.transit).map((p) => p.id))
  const [savedOrder, order] = useState(tree.order)
  const all = [...new Set([...savedOrder, ...ids])].filter((id) => ids.has(id))
  const rank = new Map(all.map((key, i) => [key, i]))
  const rows = list
    .filter((p) => !hide || Number(p.value) !== 0)
    .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
  function move(id: string, other: string) {
    const next = [...all],
      i = next.indexOf(id),
      j = next.indexOf(other)
    if (i >= 0 && j >= 0) {
      next[i] = other
      next[j] = id
      order(next)
    }
  }
  // Only count rendered branches. A single account without an institution skips levels.
  let allOpen = rows.length > 0
  function level(items: Line[], depth: number): React.ReactNode {
    if (depth === 3) {
      const movable = items.filter((p) => !p.transit).map((p) => p.id)
      return items.map((p) => {
        const c = changes[p.id],
          i = movable.indexOf(p.id)
        return (
          <div key={p.id} className="treeLeaf">
            <button
              className="textBtn"
              disabled={p.transit}
              onClick={() => open({ type: 'detail', id: p.id })}
            >
              {p.name}
              <small>
                {p.categoryLabel || tx(p.category)} · <span>{p.checked}</span>
              </small>
            </button>
            <span>
              {!p.transit && movable.length > 1 && (
                <MoveButtons
                  index={i}
                  count={movable.length}
                  label={p.name}
                  onMove={(next) => move(p.id, movable[next])}
                />
              )}
            </span>
            <button
              className="textBtn treeAmount"
              disabled={p.transit}
              aria-label={tx('编辑 {0}', p.name)}
              onClick={() => open({ type: 'position', id: p.id, line: p, focus: matches?.get(p.id) })}
            >
              <UnitAmount value={p.value} unit={p.unit} />
              <small>
                {tx('折合')} {cash(p.cny)}
              </small>
            </button>
            <Reference on={month} item={c} />
            <Reference on={annual?.on ?? year} item={annual?.rows[p.id]} pending={!annual} error={!!error} />
          </div>
        )
      })
    }
    const parts = new Map<string, Line[]>()
    for (const p of items) {
      const key = path(p, depth)
      if (!parts.has(key)) parts.set(key, [])
      parts.get(key)!.push(p)
    }
    return [...parts].map(([key, lines]) => {
      const shown = expanded.has(key)
      if (!shown) allOpen = false
      const nums = lines.flatMap((p) => (p.cny === null ? [] : [p.cny]))
      return (
        <div key={key} className={'treeBranch level' + depth}>
          <button
            className="treeToggle"
            aria-expanded={shown}
            onClick={() => {
              const next = new Set(expanded)
              if (shown) next.delete(key)
              else next.add(key)
              setExpanded(next)
            }}
          >
            {shown ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>
              {(depth === 0 &&
                (!lines[0].categoryLabel ||
                  lines[0].sign < 0 ||
                  ['现金', '活期', '定存', '理财'].includes(lines[0].category))) ||
              (depth === 2 && institutions[lines[0].id] === '未填机构')
                ? tx(branch(lines[0])[depth])
                : branch(lines[0])[depth]}{' '}
              <small>· {lines.length}</small>
            </span>
            <b>
              {nums.length ? cash(sumValues(nums)) : '—'}
              {nums.length < lines.length ? tx(' · 缺价') : ''}
            </b>
          </button>
          {shown &&
            level(lines, lines.length === 1 && institutions[lines[0].id] === '未填机构' ? 3 : depth + 1)}
        </div>
      )
    })
  }
  const branches = level(rows, 0)
  const action = tx(allOpen ? '全部折叠' : '全部展开')
  function toggleAll() {
    const next = new Set(expanded)
    for (const row of rows) {
      for (let i = 0; i < 3; i++) {
        const key = path(row, i)
        if (allOpen) next.delete(key)
        else next.add(key)
      }
    }
    setExpanded(next)
  }
  return (
    <div className="assetTree">
      <div className="row wrap treeTools">
        <button
          className="icon"
          title={action}
          aria-label={action}
          aria-expanded={allOpen}
          disabled={!rows.length}
          onClick={toggleAll}
        >
          {allOpen ? <ChevronsDownUp aria-hidden /> : <ChevronsUpDown aria-hidden />}
        </button>
        <label className="check">
          <input type="checkbox" checked={hide} onChange={(e) => zero(e.target.checked)} />
          {tx('隐藏零余额')}
        </label>
      </div>
      {error && (
        <Note warn>
          {tx('同比读取失败，')}
          {error}
        </Note>
      )}
      {rows.length ? branches : <p>{tx('当前筛选范围内没有可显示的账户。')}</p>}
    </div>
  )
}
