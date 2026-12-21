import { useState } from 'react'
import { Download, PencilLine } from 'lucide-react'
import { download } from './api'
import {
  Actions,
  Dialog,
  Field,
  Note,
  Pages,
  Panel,
  cash,
  fmt,
  previousMonthEnd,
  time,
  useBook,
  useTask,
} from './shared'

type Month = {
  month: string
  budget: string | null
  spent: string | null
  over: string | null
  surplus: string | null
  note: string
  updated: string
}

export type CardBudgetSummary = {
  month: string
  rev: number
  rows: Month[]
  complete: number
  totalBudget: string
  totalSpent: string
  totalOver: string
  totalSurplus: string
  net: string
}

const monthName = (month: string) => month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月'
const pageSize = 12

export function CardBudget({ data }: { data: CardBudgetSummary }) {
  const [editing, edit] = useState<{ data: CardBudgetSummary; month: string }>()
  const [exporting, showExport] = useState(false)
  const [page, setPage] = useState(0)
  const { month, rows, complete, totalOver, totalSurplus, net } = data
  const current = rows.find((r) => r.month === month)
  const pending = rows.length - complete
  const ratio =
    current?.budget && +current.budget > 0 && current.spent != null
      ? (+current.spent / +current.budget) * 100
      : null
  const over = Number(current?.over) > 0
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))

  return (
    <Panel
      className="cardBudget"
      title="球星卡预算与消费"
      action={
        <button className="btn primary smallBtn" onClick={() => edit({ data, month })}>
          <PencilLine size={15} />
          {current ? '更新本月' : '填写本月'}
        </button>
      }
    >
      <p className="small muted">{monthName(month)} · 独立统计，不计入资产或负债</p>
      <div className="budgetStats">
        <div>
          <small>本月月度预算</small>
          <strong>{current?.budget == null ? '待填写' : cash(current.budget)}</strong>
        </div>
        <div>
          <small>本月实际消费</small>
          <strong>{current?.spent == null ? '待填写' : cash(current.spent)}</strong>
        </div>
        <div>
          <small>本月剩余</small>
          <strong className={Number(current?.surplus) > 0 ? 'positive' : ''}>{cash(current?.surplus)}</strong>
        </div>
        <div>
          <small>本月超支</small>
          <strong className={over ? 'negative' : ''}>{cash(current?.over)}</strong>
        </div>
      </div>
      {ratio !== null ? (
        <div className="row budgetUsage">
          <div className="meter grow">
            <i className={over ? 'down' : ''} style={{ width: Math.min(100, ratio) + '%' }} />
          </div>
          <small className={over ? 'negative' : ''}>预算已用 {fmt(ratio, 1)}%</small>
        </div>
      ) : current?.over != null ? (
        <p className="small muted budgetUsage">预算为零，实际消费全额计入超支。</p>
      ) : null}
      <div className="budgetTotals" title="总超支按各月超支相加，净额已抵扣节余">
        <div className="budgetRule">
          <small>已计入</small>
          <strong>{complete} 个月</strong>
          {pending > 0 && <small className="negative">{pending} 个月待补全</small>}
        </div>
        <div>
          <small>总超支</small>
          <strong className={+totalOver > 0 ? 'negative' : ''}>{complete ? cash(totalOver) : '—'}</strong>
        </div>
        <div>
          <small>累计节余</small>
          <strong>{complete ? cash(totalSurplus) : '—'}</strong>
        </div>
        <div>
          <small>抵扣后净额</small>
          <strong className={+net > 0 ? 'negative' : +net < 0 ? 'positive' : ''}>
            {complete
              ? (+net > 0 ? '净超支 ' : +net < 0 ? '净节余 ' : '已持平 ') + cash(net.replace(/^-/, ''))
              : '—'}
          </strong>
        </div>
      </div>
      <div className="row wrap budgetLinks">
        <button
          className="link"
          onClick={() => edit({ data, month: previousMonthEnd(month + '-01').slice(0, 7) })}
        >
          补录往月
        </button>
        {!!rows.length && (
          <button className="link" onClick={() => showExport(true)}>
            <Download size={14} />
            导出预算与消费
          </button>
        )}
      </div>
      {!!rows.length && (
        <details className="budgetHistory">
          <summary>月度记录 · {rows.length} 个月</summary>
          {complete > 0 && (
            <p className="row wrap budgetSum">
              <small>已填完整的 {complete} 个月</small>
              <span>
                预算合计 <b>{cash(data.totalBudget)}</b>
              </span>
              <span>
                消费合计 <b>{cash(data.totalSpent)}</b>
              </span>
            </p>
          )}
          <div className="tableScroll">
            <table>
              <thead>
                <tr>
                  <th>月份</th>
                  <th className="num">月度预算</th>
                  <th className="num">实际消费</th>
                  <th className="num">超支</th>
                  <th className="num">节余</th>
                  <th>备注</th>
                  <th className="num">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(index * pageSize, (index + 1) * pageSize).map((r) => (
                  <tr key={r.month}>
                    <td>
                      {r.month}
                      {r.over === null && <small>待补全</small>}
                    </td>
                    <td className="num" data-label="月度预算">
                      {cash(r.budget)}
                    </td>
                    <td className="num" data-label="实际消费">
                      {cash(r.spent)}
                    </td>
                    <td className={'num ' + (Number(r.over) > 0 ? 'negative' : '')} data-label="超支">
                      {cash(r.over)}
                    </td>
                    <td className="num" data-label="节余">
                      {cash(r.surplus)}
                    </td>
                    <td className="budgetNote">{r.note || '—'}</td>
                    <td className="num">
                      <button
                        className="link"
                        aria-label={'编辑 ' + r.month}
                        onClick={() => edit({ data, month: r.month })}
                      >
                        编辑
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pages n={rows.length} index={index} size={pageSize} change={setPage} />
          </div>
        </details>
      )}
      {editing && <BudgetEditor {...editing} close={() => edit(undefined)} />}
      {exporting && <BudgetExport close={() => showExport(false)} />}
    </Panel>
  )
}

function BudgetEditor({
  data,
  month: initial,
  close,
}: {
  data: CardBudgetSummary
  month: string
  close: () => void
}) {
  const { state, mutate } = useBook()
  const task = useTask()
  const current = initial === data.month
  const last = previousMonthEnd(data.month + '-01').slice(0, 7)
  const lastBudget = data.rows.find((r) => r.month === last)?.budget
  function values(month: string) {
    const r = data.rows.find((x) => x.month === month)
    return { month, budget: r?.budget ?? '', spent: r?.spent ?? '', note: r?.note ?? '' }
  }
  const [form, set] = useState(() => values(initial))
  const row = data.rows.find((r) => r.month === form.month)
  const stale = data.rev !== state.rev
  const changeMonth = (month: string) => {
    const saved = values(form.month)
    if (
      (saved.budget !== form.budget || saved.spent !== form.spent || saved.note !== form.note) &&
      !window.confirm('切换月份将放弃未保存的修改，继续吗？')
    )
      return
    set(values(month))
    task.fail('')
  }
  const remove = () => {
    if (!window.confirm('删除 ' + monthName(form.month) + ' 的预算和消费记录？累计金额会重新计算。')) return
    void task.run(async () => {
      await mutate(
        'card_budget_remove',
        { month: form.month, rev: data.rev, confirm: true },
        '已删除该月记录',
      )
      close()
    })
  }

  return (
    <Dialog
      title={current ? monthName(initial) + ' · 球星卡预算与消费' : '往月预算与消费'}
      desc="按人民币填写整月累计数。再次保存会替换该月原数。"
      close={close}
    >
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          await mutate(
            'card_budget',
            { ...form, rev: data.rev },
            monthName(form.month) + ' 的预算与消费已保存',
          )
          close()
        })}
      >
        <div className="formGrid">
          {!current && (
            <Field label="记录月份" wide hint="选中已有记录的月份，会带出该月原数。">
              <input
                type="month"
                required
                min="1900-01"
                max={last}
                value={form.month}
                onChange={(e) => changeMonth(e.target.value)}
              />
            </Field>
          )}
          <Field label="月度预算（元）">
            <input
              inputMode="decimal"
              placeholder="可填 0"
              value={form.budget}
              onChange={(e) => set({ ...form, budget: e.target.value })}
            />
          </Field>
          <Field label={current ? '本月已消费总额（元）' : '已消费总额（元）'}>
            <input
              inputMode="decimal"
              placeholder="无需逐笔记录"
              value={form.spent}
              onChange={(e) => set({ ...form, spent: e.target.value })}
            />
          </Field>
          <Field label="备注（选填）" wide>
            <input
              maxLength={200}
              value={form.note}
              onChange={(e) => set({ ...form, note: e.target.value })}
            />
          </Field>
        </div>
        {current && lastBudget != null && !form.budget.trim() && (
          <div>
            <button className="link" type="button" onClick={() => set({ ...form, budget: lastBudget })}>
              沿用上月预算 {cash(lastBudget)}
            </button>
          </div>
        )}
        <Note>没有消费请填 0。任一金额留空，该月就暂不计入超支与节余。</Note>
        {row && <small>上次更新 {time(row.updated)}</small>}
        {stale && <Note warn>账本已有更新，请关闭后重新打开核对。</Note>}
        {task.alert}
        <Actions
          label={current ? '保存本月记录' : '保存该月记录'}
          disabled={stale || task.pending || !form.month || (!form.budget.trim() && !form.spent.trim())}
          cancel={close}
        >
          {row && (
            <button
              className="link dangerText"
              type="button"
              disabled={stale || task.pending}
              onClick={remove}
            >
              删除该月
            </button>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}

function BudgetExport({ close }: { close: () => void }) {
  const { msg } = useBook()
  const task = useTask()
  const [full, setFull] = useState(false)
  return (
    <Dialog
      title="导出球星卡预算与消费"
      desc="Excel 仅含月度记录和累计统计，默认隐藏金额与备注。"
      close={close}
    >
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          await download('card-budget/export', { full })
          close()
          msg('预算与消费文件已生成')
        })}
      >
        <label className="check">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          导出完整金额和备注
        </label>
        {full && <Note warn>导出文件为明文，请保存在安全的位置。</Note>}
        {task.alert}
        <Actions label={full ? '确认完整导出' : '脱敏导出'} disabled={task.pending} cancel={close} />
      </form>
    </Dialog>
  )
}
