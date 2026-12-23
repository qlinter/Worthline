import { useState } from 'react'
import type { Metrics, Section } from './SpecialEditor'
import { Download, PencilLine } from 'lucide-react'
import { ExportDialog } from './ExportDialog'
import {
  Actions,
  Dialog,
  Field,
  Note,
  usePagination,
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
  calculatedOver: string
  overAdjustment: string
  manualOver: boolean
  totalOver: string
  totalSurplus: string
  net: string
}

const monthName = (month: string) => month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月'

export function CardBudget({
  data,
  section,
  metrics,
}: {
  data: CardBudgetSummary
  section: Section
  metrics: Metrics
}) {
  const { labels, hidden } = metrics
  const [editing, edit] = useState<{ data: CardBudgetSummary; month: string }>()
  const [adjusting, adjust] = useState<CardBudgetSummary>()
  const [exporting, showExport] = useState(false)

  const { month, rows, complete, totalOver, totalSurplus, net } = data
  const current = rows.find((r) => r.month === month)
  const hasTotals = complete > 0 || data.manualOver
  const pending = rows.length - complete
  const ratio =
    current?.budget && +current.budget > 0 && current.spent != null
      ? (+current.spent / +current.budget) * 100
      : null
  const over = Number(current?.over) > 0
  const { items, controls } = usePagination(rows, 12)

  return (
    <div className="cardBudget">
      <div className="row spaced wrap">
        <h3>预算与消费</h3>
        <button className="btn primary smallBtn" onClick={() => edit({ data, month })}>
          <PencilLine size={15} />
          {current ? '更新本月' : '填写本月'}
        </button>
      </div>
      <p className="small muted">{monthName(month)} · 不计入资产或负债</p>
      <div className="budgetStats">
        {!hidden.includes('budget') && (
          <div>
            <small>{labels.budget}</small>
            <strong>{current?.budget == null ? '待填写' : cash(current.budget)}</strong>
          </div>
        )}
        {!hidden.includes('spent') && (
          <div>
            <small>{labels.spent}</small>
            <strong>{current?.spent == null ? '待填写' : cash(current.spent)}</strong>
          </div>
        )}
        {!hidden.includes('surplus') && (
          <div>
            <small>{labels.surplus}</small>
            <strong className={Number(current?.surplus) > 0 ? 'positive' : ''}>
              {cash(current?.surplus)}
            </strong>
          </div>
        )}
        {!hidden.includes('over') && (
          <div>
            <small>{labels.over}</small>
            <strong className={over ? 'negative' : ''}>{cash(current?.over)}</strong>
          </div>
        )}
      </div>
      {ratio !== null ? (
        <div className="row budgetUsage">
          <div className="meter grow">
            <i className={over ? 'down' : ''} style={{ width: Math.min(100, ratio) + '%' }} />
          </div>
          <small className={over ? 'negative' : ''}>预算已用 {fmt(ratio, 1)}%</small>
        </div>
      ) : current?.over != null ? (
        <p className="small muted budgetUsage">零预算 · 全额超支</p>
      ) : null}
      <div className="budgetTotals" title="总超支包含手动调整，净额已抵扣节余">
        {!hidden.includes('months') && (
          <div className="budgetRule">
            <small>{labels.months}</small>
            <strong>{complete} 个月</strong>
            {pending > 0 && <small className="negative">{pending} 个月待补全</small>}
          </div>
        )}
        {!hidden.includes('totalOver') && (
          <div>
            <button
              className="link editOver"
              aria-label={'编辑' + labels.totalOver}
              onClick={() => adjust(data)}
            >
              {labels.totalOver}
              <PencilLine size={13} />
            </button>
            <strong className={+totalOver > 0 ? 'negative' : ''}>{hasTotals ? cash(totalOver) : '—'}</strong>
            {Number(data.overAdjustment) !== 0 && <small>已调整 {cash(data.overAdjustment, 2, true)}</small>}
          </div>
        )}
        {!hidden.includes('totalSurplus') && (
          <div>
            <small>{labels.totalSurplus}</small>
            <strong>{hasTotals ? cash(totalSurplus) : '—'}</strong>
          </div>
        )}
        {!hidden.includes('net') && (
          <div>
            <small>{labels.net}</small>
            <strong className={+net > 0 ? 'negative' : +net < 0 ? 'positive' : ''}>
              {hasTotals
                ? (+net > 0 ? '净超支 ' : +net < 0 ? '净节余 ' : '已持平 ') + cash(net.replace(/^-/, ''))
                : '—'}
            </strong>
          </div>
        )}
      </div>
      <div className="row wrap budgetLinks">
        <button className="link" onClick={() => edit({ data, month: previousMonthEnd(month).slice(0, 7) })}>
          补录往月
        </button>
        {(!!rows.length || data.manualOver) && (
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
                {items.map((r) => (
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
            {controls}
          </div>
        </details>
      )}
      {adjusting && (
        <OverEditor
          data={adjusting}
          section={section}
          label={labels.totalOver}
          close={() => adjust(undefined)}
        />
      )}
      {editing && <BudgetEditor {...editing} section={section} close={() => edit(undefined)} />}
      {exporting && (
        <ExportDialog budget section={section.id} name={section.name} close={() => showExport(false)} />
      )}
    </div>
  )
}

function OverEditor({
  data,
  section,
  label,
  close,
}: {
  data: CardBudgetSummary
  section: Section
  label: string
  close: () => void
}) {
  const { mutate } = useBook()
  const task = useTask()
  const [amount, set] = useState(data.totalOver)
  async function save(reset = false) {
    await mutate(
      'budget_over',
      { section: section.id, month: data.month, rev: data.rev, totalOver: amount, reset },
      reset ? '已按月汇总' : '总超支已更新',
    )
    close()
  }
  return (
    <Dialog title={'编辑' + label} desc={section.name} close={close}>
      <form className="stack" onSubmit={task.submit(() => save())}>
        <Field label={label + '（元）'}>
          <input
            inputMode="decimal"
            autoFocus
            required
            value={amount}
            onFocus={(e) => e.target.select()}
            onChange={(e) => set(e.target.value)}
          />
        </Field>
        <small>按月合计 {cash(data.calculatedOver)}。修改只调整差额，之后仍随月度记录变化。</small>
        {task.alert}
        <Actions label="保存" cancel={close} disabled={task.pending}>
          {data.manualOver && (
            <button
              type="button"
              className="link"
              disabled={task.pending}
              onClick={() => task.run(() => save(true))}
            >
              恢复按月计算
            </button>
          )}
          <span className="grow" />
        </Actions>
      </form>
    </Dialog>
  )
}

function BudgetEditor({
  data,
  section,
  month: initial,
  close,
}: {
  data: CardBudgetSummary
  section: Section
  month: string
  close: () => void
}) {
  const { state, mutate } = useBook()
  const task = useTask()
  const current = initial === data.month
  const last = previousMonthEnd(data.month).slice(0, 7)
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
        { section: section.id, month: form.month, rev: data.rev, confirm: true },
        '已删除该月记录',
      )
      close()
    })
  }

  return (
    <Dialog
      title={current ? monthName(initial) + ' · ' + section.name + '预算与消费' : '往月预算与消费'}
      desc={row ? '保存后将替换该月记录。' : undefined}
      close={close}
    >
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          await mutate(
            'card_budget',
            { ...form, section: section.id, rev: data.rev },
            monthName(form.month) + ' 的预算与消费已保存',
          )
          close()
        })}
      >
        <div className="formGrid">
          {!current && (
            <Field label="记录月份" wide>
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
              placeholder="未消费填 0"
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
        {(!form.budget.trim() || !form.spent.trim()) && <small>未填完整的月份不参与累计</small>}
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
