import { cash, sumValues } from './amounts'
import { useState, useEffect } from 'react'
import { api, errorText } from './api'
import type { ChangeDetail } from './types'
import type { Account } from './MonthlyChecklist'
import { Tag, useBook, balance } from './shared'

type Comparison = { previous: string; threshold: string; rows: Record<string, ChangeDetail> }
export function MonthComparison({
  on,
  items,
  rows,
  shown,
  revision,
  dirty,
  invalid,
}: {
  on: string
  items: Record<string, string>
  rows: Account[]
  shown: Account[]
  revision: number
  dirty: boolean
  invalid: boolean
}) {
  const { open, state } = useBook()
  const [full, expand] = useState(false)
  const [result, set] = useState<Comparison>()
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    set(undefined)
    fail('')
    if (invalid) return
    const timer = setTimeout(
      () =>
        api<Comparison>('monthly-analysis', { on, items, rev: revision })
          .then((r) => {
            if (active) set(r)
          })
          .catch((e) => {
            if (active) fail(errorText(e))
          }),
      200,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [revision, on, items, invalid, state.market.revision])
  if (invalid || error) return <p className="error">{error || '请先修正无效金额。'}</p>
  if (!result) return <p>正在计算环比…</p>
  const pending = rows.filter((p) => !p.debt && !p.done)
  const covered = pending.flatMap((p) => result.rows[p.id].after ?? [])
  const ranked = rows
    .filter((p) => !p.debt && result.rows[p.id].delta !== null)
    .sort((a, b) => Number(result.rows[b.id].delta) - Number(result.rows[a.id].delta))
  const top = (p: Account | undefined, dir: number) =>
    p && Number(result.rows[p.id].delta) * dir > 0 ? p.name + ' ' + cash(result.rows[p.id].delta, true) : '—'
  return (
    <div className="insightBox monthlyCompare">
      <div className="row spaced wrap">
        <b>月度环比 · 对比 {result.previous}</b>
        <Tag>{dirty ? '输入预览' : Object.keys(items).length ? '含暂存值' : '已保存余额'}</Tag>
      </div>
      <div className="insightStats">
        <div>
          <small>资产增加最多</small>
          <b>{top(ranked[0], 1)}</b>
        </div>
        <div>
          <small>资产减少最多</small>
          <b>{top(ranked.at(-1), -1)}</b>
        </div>
        <div>
          <small>尚未确认资产 · {pending.length} 项</small>
          <b>
            {cash(sumValues(covered))}
            {pending.length !== covered.length ? ' · 部分缺价' : ''}
          </b>
        </div>
      </div>
      {dirty && <small>记录变动前请先暂存或更新余额。</small>}
      {shown.length > 12 && (
        <button className="link" onClick={() => expand(!full)}>
          {full ? '只看前 12 项' : '展开全部 ' + shown.length + ' 项对比'}
        </button>
      )}
      {shown.slice(0, full ? undefined : 12).map((p) => {
        const c = result.rows[p.id]
        const direction = Number(c.delta) * (p.debt ? -1 : 1) > 0 ? '增加' : '减少'
        return (
          <div className="auditRow row wrap" key={p.id}>
            <div className="grow">
              <b>{p.name}</b> {p.debt && <Tag>负债</Tag>} {c.alert && <Tag kind="warn">变化较大</Tag>}
              <small>
                {c.before === null
                  ? '无上月记录'
                  : '上月 ' + balance(c.before, p.unit) + '（核对于 ' + c.previousChecked + '）'}{' '}
                → 本月 {balance(items[p.id] && items[p.id] !== 'keep' ? items[p.id] : p.base, p.unit)}{' '}
                {p.unit}
              </small>
              <small>
                原币或数量变化 {balance(c.amount, p.unit)} · 人民币变化 {cash(c.delta, true)}{' '}
                {c.delayed ? ' · 报价延迟' : ''}
              </small>
            </div>
            {c.delta !== null && Number(c.delta) !== 0 && (
              <button
                disabled={dirty}
                className="link"
                onClick={() =>
                  open({
                    type: 'event',
                    seed: {
                      book: p.book,
                      on,
                      type: '其他',
                      direction,
                      amount: c.delta!.replace(/^-/, ''),
                      note:
                        p.name +
                        ' · 对比 ' +
                        result.previous +
                        ' 的' +
                        (p.debt ? '负债' : '资产') +
                        '账面变化（含估值影响）',
                    },
                  })
                }
              >
                记录重大变动
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
