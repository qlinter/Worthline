import { useState } from 'react'
import { ChevronRight, ChevronDown, ArrowUp, ArrowDown } from 'lucide-react'
import type { Line } from './types'
import { cash, previousMonthEnd, UnitAmount, useBook, useTask } from './shared'

// Sum unrounded decimal strings before formatting a group subtotal, including small crypto balances.
export function sumValues(values: string[]) {
  const scale = values.reduce((n, s) => Math.max(n, s.split('.')[1]?.length || 0), 0)
  const sum = values.reduce((n, v) => {
    const [a, b = ''] = v.split('.')
    return n + BigInt(a + b.padEnd(scale, '0'))
  }, 0n)
  if (!scale) return String(sum)
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, '0')
  return (sum < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale)
}
export function AccountTree({ list }: { list: Line[] }) {
  const { state, scope, open, mutate } = useBook()
  const { changes, tree, institutions } = state.analysis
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
  const [expanded, set] = useState(tree.expanded)
  const [hide, zero] = useState(tree.hideZero)
  const ids = new Set(state.current.lines.filter((p) => !p.transit).map((p) => p.id))
  const [savedOrder, order] = useState(tree.order)
  const all = [...new Set([...savedOrder, ...ids])].filter((id) => ids.has(id))
  const rank = new Map(all.map((key, i) => [key, i]))
  const rows = list
    .filter((p) => !hide || Number(p.value) !== 0)
    .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
  const task = useTask()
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
                {p.categoryLabel || p.category} · {p.checked}
              </small>
            </button>
            <span>
              {!p.transit && movable.length > 1 && (
                <>
                  <button
                    className="icon"
                    disabled={i <= 0}
                    aria-label={'上移 ' + p.name}
                    onClick={() => move(p.id, movable[i - 1])}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    className="icon"
                    disabled={i === movable.length - 1}
                    aria-label={'下移 ' + p.name}
                    onClick={() => move(p.id, movable[i + 1])}
                  >
                    <ArrowDown size={14} />
                  </button>
                </>
              )}
            </span>
            <button
              className="textBtn treeAmount"
              disabled={p.transit}
              aria-label={'编辑 ' + p.name}
              onClick={() => open({ type: 'position', id: p.id, line: p })}
            >
              <UnitAmount value={p.value} unit={p.unit} />
              <small>折合 {cash(p.cny)}</small>
            </button>
            <span>
              上月 {cash(c.beforeCny)}
              <small>
                {c.before === null ? '无上月记录' : '变化 ' + cash(c.delta, 2, true)}
                {c.delayed ? ' · 延迟' : ''}
              </small>
            </span>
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
      const shown = expanded.includes(key)
      const nums = lines.flatMap((p) => (p.cny === null ? [] : [p.cny]))
      return (
        <div key={key} className={'treeBranch level' + depth}>
          <button
            className="treeToggle"
            aria-expanded={shown}
            onClick={() => set(shown ? expanded.filter((k) => k !== key) : [...expanded, key])}
          >
            {shown ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>
              {branch(lines[0])[depth]} <small>· {lines.length}</small>
            </span>
            <b>
              {nums.length ? cash(sumValues(nums)) : '—'}
              {nums.length < lines.length ? ' · 缺价' : ''}
            </b>
          </button>
          {shown &&
            level(lines, lines.length === 1 && institutions[lines[0].id] === '未填机构' ? 3 : depth + 1)}
        </div>
      )
    })
  }
  return (
    <div className="assetTree">
      <div className="row wrap">
        <button
          className="link"
          onClick={() => set([...new Set(rows.flatMap((p) => [0, 1, 2].map((i) => path(p, i))))])}
        >
          全部展开
        </button>
        <button className="link" onClick={() => set([])}>
          全部折叠
        </button>
        <label className="check">
          <input type="checkbox" checked={hide} onChange={(e) => zero(e.target.checked)} />
          隐藏零余额
        </label>
        <button
          className="btn smallBtn"
          disabled={task.pending}
          onClick={() =>
            task.run(() =>
              mutate(
                'tree',
                { scope, order: all, expanded, hideZero: hide },
                '已记住这个账本的展开状态和顺序',
              ),
            )
          }
        >
          记住视图
        </button>
      </div>
      <p className="small">对比 {previousMonthEnd(state.today)}</p>
      {task.alert}
      {rows.length ? level(rows, 0) : <p>当前筛选范围内没有可显示的账户。</p>}
    </div>
  )
}
