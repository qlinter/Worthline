import { useState } from 'react'
import { Module, PageLayout } from './PageLayout'
import { useResource } from './useResource'
import { Field, Actions, Dialog, Loading, cash, fmt, useTask, useBook, Panel, Empty } from './shared'
import type { Line } from './types'
import { Plus, Settings2 } from 'lucide-react'
import { CardBudget, type CardBudgetSummary } from './CardBudget'

import { ReturnEntries, type ReturnLine } from './ReturnEntries'
import { kinds, type Metrics, type SpecialCatalog, type Section } from './SpecialEditor'

type Stage = { name: string; year: string; amount: string; funded?: string | null }
type Plan = {
  year: string
  paid: string
  spent: string
  stages: Stage[]
  goal: string
  auto: boolean
  gap: string | null
  growth: string | null
}
type SpecialRow = Section & { total: string | null; lines: Line[]; budget?: CardBudgetSummary; plan?: Plan }
type SpecialView = Omit<SpecialCatalog, 'sections'> & { sections: SpecialRow[] }

function GoalForm({
  initial,
  section,
  rev,
  close,
}: {
  initial: Plan
  section: Section
  rev: number
  close: () => void
}) {
  const { mutate } = useBook()
  const [plan, set] = useState(initial)
  const [goal, total] = useState(initial.auto ? '' : initial.goal)
  const task = useTask()
  return (
    <form
      className="stack"
      onSubmit={task.submit(async () => {
        await mutate('settings', { goal, education: plan, section: section.id, rev }, '目标已保存')
        close()
      })}
    >
      <div className="formGrid">
        <Field label={section.name + '目标'} hint="留空自动合计子目标">
          <input value={goal} inputMode="decimal" onChange={(e) => total(e.target.value)} />
        </Field>
        <Field label="预计使用年份">
          <input
            value={plan.year}
            placeholder="如 2040"
            inputMode="numeric"
            maxLength={4}
            onChange={(e) => set({ ...plan, year: e.target.value })}
          />
        </Field>
        <Field label="累计实际投入">
          <input
            value={plan.paid}
            inputMode="decimal"
            onChange={(e) => set({ ...plan, paid: e.target.value })}
          />
        </Field>
        <Field label="累计已使用">
          <input
            value={plan.spent}
            inputMode="decimal"
            onChange={(e) => set({ ...plan, spent: e.target.value })}
          />
        </Field>
      </div>
      <div className="row spaced wrap">
        <h3>阶段目标</h3>
        <button
          type="button"
          className="link"
          onClick={() => set({ ...plan, stages: [...plan.stages, { name: '', year: '', amount: '' }] })}
        >
          添加子目标
        </button>
      </div>
      {plan.stages.map((s, i) => {
        function edit(change: Partial<Stage>) {
          if (plan) set({ ...plan, stages: plan.stages.map((r, j) => (i === j ? { ...r, ...change } : r)) })
        }
        return (
          <div className="eduStage" key={i}>
            <Field label="子目标名称">
              <input
                required
                maxLength={60}
                value={s.name}
                placeholder="如 大学学费"
                onChange={(e) => edit({ name: e.target.value })}
              />
            </Field>
            <Field label="使用年份">
              <input
                inputMode="numeric"
                maxLength={4}
                value={s.year}
                onChange={(e) => edit({ year: e.target.value })}
              />
            </Field>
            <Field label="目标金额">
              <input
                required
                inputMode="decimal"
                value={s.amount}
                onChange={(e) => edit({ amount: e.target.value })}
              />
            </Field>
            <button
              className="link dangerText"
              type="button"
              onClick={() => set({ ...plan, stages: plan.stages.filter((_, j) => i !== j) })}
            >
              移除
            </button>
          </div>
        )
      })}

      {task.alert}
      <Actions cancel={close} label="保存设置" disabled={task.pending} />
    </form>
  )
}

function GoalProgress({ plan, metrics }: { plan: Plan; metrics: Metrics }) {
  return (
    <>
      {plan.paid !== '' && (
        <div className="insightStats">
          {(['paid', 'spent', 'growth'] as const)
            .filter((k) => !metrics.hidden.includes(k))
            .map((k) => (
              <div key={k}>
                <small>{metrics.labels[k]}</small>
                <strong>{cash(plan[k], 2, k === 'growth')}</strong>
              </div>
            ))}
        </div>
      )}
      {plan.stages.length > 0 && (
        <div className="stageBox">
          <b>阶段覆盖试算</b>
          <small>按使用年份分配 · 已覆盖 / 目标</small>
          {plan.stages.map((s, i) => (
            <div key={i} className="pair">
              <span>
                {s.year || '待定'} · {s.name}
              </span>
              <b>
                {cash(s.funded)} / {cash(s.amount)}
              </b>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function Goals({ row, metrics, rev }: { row: SpecialRow; metrics: Metrics; rev: number }) {
  const plan = row.plan!
  const [current, edit] = useState<{ plan: Plan; rev: number }>()
  const goal = plan.goal
  const percent = +goal > 0 && row.total !== null ? (Number(row.total) / Number(goal)) * 100 : null
  return (
    <div className="sectionGoals">
      <div className="row wrap spaced">
        {metrics.hidden.includes('target') ? (
          <span />
        ) : (
          <b>
            {metrics.labels.target} · {goal ? cash(goal) : '未设置'}
            {plan.year ? ' · ' + plan.year + ' 年' : ''}
          </b>
        )}
        <button className="link" aria-label={'设置' + row.name + '目标'} onClick={() => edit({ plan, rev })}>
          设置目标
        </button>
      </div>
      {percent !== null && (
        <div className="goalProgress">
          <div className="row wrap spaced">
            {metrics.hidden.includes('gap') ? (
              <span />
            ) : (
              <span>
                {metrics.labels.gap} {cash(plan.gap)}
              </span>
            )}
            <b>{fmt(percent, 1)}%</b>
          </div>
          <div className="progressBar">
            <i style={{ width: Math.max(0, Math.min(100, percent)) + '%' }} />
          </div>
        </div>
      )}
      <GoalProgress plan={plan} metrics={metrics} />
      {current && (
        <Dialog large title={'设置' + row.name + '目标'} desc="单位 · 人民币" close={() => edit(undefined)}>
          <GoalForm initial={current.plan} section={row} rev={current.rev} close={() => edit(undefined)} />
        </Dialog>
      )}
    </div>
  )
}

function SpecialPanel({
  row,
  defaults,
  rev,
}: {
  row: SpecialRow
  defaults: Record<string, string>
  rev: number
}) {
  const { state, open } = useBook()
  const metrics = { labels: { ...defaults, ...row.labels }, hidden: row.hidden }
  const categories = row.categories.filter((key) => state.categoryOptions[key])
  const configure = () => open({ type: 'special', id: row.id })
  return (
    <Panel
      className={'specialPanel ' + row.kind + 'Panel'}
      title={row.name}
      action={
        <button className="link" aria-label={'编辑专项 ' + row.name} onClick={configure}>
          <Settings2 size={15} />
          编辑专项
        </button>
      }
    >
      <div className="specialSummary">
        <div className="grow">
          <div className="categoryLinks">
            {row.kind !== 'budget' && <small>{kinds[row.kind]}</small>}
            {categories.map((key) => (
              <button
                key={key}
                className="categoryLink"
                title="管理分类"
                aria-label={'管理分类 ' + state.categoryOptions[key].name}
                onClick={() => open({ type: 'categories', selected: key })}
              >
                {state.categoryOptions[key].name}
              </button>
            ))}
            {!categories.length && <small>未关联分类</small>}
          </div>
          {categories.length > 0 ? (
            <strong>{row.total === null ? '待补报价' : cash(row.total)}</strong>
          ) : (
            <button className="link" onClick={configure}>
              选择账户分类
            </button>
          )}
        </div>
        {!!categories.length && (
          <button
            className="btn smallBtn"
            aria-label={'为' + row.name + '添加账户'}
            onClick={() => open({ type: 'position', category: categories[0] })}
          >
            <Plus size={14} />
            添加账户
          </button>
        )}
      </div>
      {row.plan && <Goals row={row} metrics={metrics} rev={rev} />}
      {row.kind === 'returns' ? (
        <div className="stack storeReturns">
          {row.lines.map((line) => (
            <ReturnEntries
              key={line.id}
              row={line as ReturnLine}
              section={row.id}
              metrics={metrics}
              rev={rev}
            />
          ))}
        </div>
      ) : (
        <div className="entryList">
          {row.lines.map((p) => (
            <div key={p.id} className="cardBalance">
              <button className="grow textBtn" onClick={() => open({ type: 'detail', id: p.id, holding: p })}>
                {p.name}
                <small>
                  {state.bookNames[p.book]} · {p.categoryLabel || p.category} · {p.checked}
                </small>
              </button>
              <strong>{p.cny === null ? '缺价' : cash(p.cny)}</strong>
              <button
                className="link"
                aria-label={'编辑 ' + p.name}
                onClick={() => open({ type: 'position', id: p.id, line: p })}
              >
                编辑
              </button>
            </div>
          ))}
        </div>
      )}
      {!!categories.length && !row.lines.length && <small className="emptySmall">暂无关联账户</small>}
      {row.budget && <CardBudget data={row.budget} section={row} metrics={metrics} />}
      {!!row.extras.length && (
        <div className="extraMetrics">
          {row.extras.map((extra) => (
            <div key={extra.label}>
              <small>{extra.label}</small>
              <b>{extra.value || '—'}</b>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}

export function Special({ selected }: { selected: string }) {
  const { state } = useBook()
  const { data, error } = useResource<SpecialView>(
    'special',
    [state.rev, state.market.revision, state.today].join(':'),
  )
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    )
  if (!data) return <Loading />
  if (!data.sections.length) return <Empty title="暂无专项" desc="新增专项后，选择需要统计的账户分类。" />
  return (
    <PageLayout page="special">
      {data.sections
        .filter((row) => !selected || row.id === selected)
        .map((row) => (
          <Module key={row.id} id={row.id} label={row.name}>
            <SpecialPanel row={row} defaults={data.fields[row.kind]} rev={data.rev} />
          </Module>
        ))}
    </PageLayout>
  )
}
