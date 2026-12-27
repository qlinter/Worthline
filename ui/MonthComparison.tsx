import { countLabel, tx } from './i18n'
import { cash, sumValues } from './amounts'
import { useState } from 'react'
import { usePreview } from './useResource'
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
  const { data: result, error } = usePreview<Comparison>(
    'monthly-analysis',
    invalid ? null : { on, items, rev: revision },
    200,
    state.market.revision,
  )
  if (invalid || error) return <p className="error">{error || tx('请先修正无效金额。')}</p>
  if (!result) return <p>{tx('正在计算环比…')}</p>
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
        <b>
          {tx('月度环比 · 对比')} {result.previous}
        </b>
        <Tag>{dirty ? tx('输入预览') : Object.keys(items).length ? tx('含暂存值') : tx('已保存余额')}</Tag>
      </div>
      <div className="insightStats">
        <div>
          <small>{tx('资产增加最多')}</small>
          <b>{top(ranked[0], 1)}</b>
        </div>
        <div>
          <small>{tx('资产减少最多')}</small>
          <b>{top(ranked.at(-1), -1)}</b>
        </div>
        <div>
          <small>
            {tx('尚未确认资产 ·')} {pending.length} {countLabel(pending.length, '项')}
          </small>
          <b>
            {cash(sumValues(covered))}
            {pending.length !== covered.length ? tx(' · 部分缺价') : ''}
          </b>
        </div>
      </div>
      {dirty && <small>{tx('记录变动前请先暂存或更新余额。')}</small>}
      {shown.length > 12 && (
        <button className="link" onClick={() => expand(!full)}>
          {full ? tx('只看前 12 项') : tx('展开全部 {0} 项对比', shown.length)}
        </button>
      )}
      {shown.slice(0, full ? undefined : 12).map((p) => {
        const c = result.rows[p.id]
        const direction = Number(c.delta) * (p.debt ? -1 : 1) > 0 ? '增加' : '减少'
        return (
          <div className="auditRow row wrap" key={p.id}>
            <div className="grow">
              <b>{p.name}</b> {p.debt && <Tag>{tx('负债')}</Tag>}{' '}
              {c.alert && <Tag kind="warn">{tx('变化较大')}</Tag>}
              <small>
                {c.before === null
                  ? tx('无上月记录')
                  : tx('上月 {0}（核对于 {1}）', balance(state, c.before, p.unit), c.previousChecked)}{' '}
                {tx('→ 本月')}{' '}
                {balance(state, items[p.id] && items[p.id] !== 'keep' ? items[p.id] : p.base, p.unit)}{' '}
                {p.unit}
              </small>
              <small>
                {tx('原币或数量变化')} {balance(state, c.amount, p.unit)} {tx('· 人民币变化')}{' '}
                {cash(c.delta, true)} {c.delayed ? tx(' · 报价延迟') : ''}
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
                      note: tx(
                        '{0} · 对比 {1} 的{2}账面变化（含估值影响）',
                        p.name,
                        result.previous,
                        tx(p.debt ? '负债' : '资产'),
                      ),
                    },
                  })
                }
              >
                {tx('记录重大变动')}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
