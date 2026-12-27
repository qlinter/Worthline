import { portfolioName } from './displayLabels'
import { tx } from './i18n'
import { cash, percentText } from './amounts'
import { useEffect, useRef, useState } from 'react'
import { Module, PageLayout } from './PageLayout'
import { CryptoInvestment } from './CryptoInvestment'
import { presetId, type CryptoSummary } from './crypto'
import { useResource, valuationRevision } from './useResource'
import { Field, Actions, Dialog, Loading, useTask, useBook } from './shared'
import type { Line } from './types'
import { Plus, Layers3, Target, Settings2 } from 'lucide-react'
import { CardBudget, type CardBudgetSummary } from './CardBudget'
import { ReturnEntries, type ReturnLine } from './ReturnEntries'
import { fieldMetrics, type Metrics, type SpecialCatalog, type Section } from './specials'
import { SpecialBalance, SpecialHeader, SpecialExtras } from './SpecialHeader'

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
type SpecialRow = Section & {
  total: string | null
  lines: Line[]
  budget?: CardBudgetSummary
  plan?: Plan
  summary?: CryptoSummary
}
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
      className="stack specialGoalEditor"
      onSubmit={task.submit(async () => {
        await mutate('settings', { goal, education: plan, section: section.id, rev }, tx('目标已保存'))
        close()
      })}
    >
      <div className="formGrid">
        <Field label={tx('{0}目标', section.name)} hint={tx('留空自动合计子目标')}>
          <input value={goal} inputMode="decimal" onChange={(e) => total(e.target.value)} />
        </Field>
        <Field label={tx('预计使用年份')}>
          <input
            value={plan.year}
            placeholder={tx('如 2040')}
            inputMode="numeric"
            maxLength={4}
            onChange={(e) => set({ ...plan, year: e.target.value })}
          />
        </Field>
        <Field label={tx('累计实际投入')}>
          <input
            value={plan.paid}
            inputMode="decimal"
            onChange={(e) => set({ ...plan, paid: e.target.value })}
          />
        </Field>
        <Field label={tx('累计已使用')}>
          <input
            value={plan.spent}
            inputMode="decimal"
            onChange={(e) => set({ ...plan, spent: e.target.value })}
          />
        </Field>
      </div>
      <div className="row spaced wrap">
        <h3>{tx('阶段目标')}</h3>
        <button
          type="button"
          className="link"
          onClick={() => set({ ...plan, stages: [...plan.stages, { name: '', year: '', amount: '' }] })}
        >
          {tx('添加子目标')}
        </button>
      </div>
      {plan.stages.map((s, i) => {
        function edit(change: Partial<Stage>) {
          if (plan) set({ ...plan, stages: plan.stages.map((r, j) => (i === j ? { ...r, ...change } : r)) })
        }
        return (
          <div className="eduStage" key={i}>
            <Field label={tx('子目标名称')}>
              <input
                required
                maxLength={60}
                value={s.name}
                placeholder={tx('如 大学学费')}
                onChange={(e) => edit({ name: e.target.value })}
              />
            </Field>
            <Field label={tx('使用年份')}>
              <input
                inputMode="numeric"
                maxLength={4}
                value={s.year}
                onChange={(e) => edit({ year: e.target.value })}
              />
            </Field>
            <Field label={tx('目标金额')}>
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
              {tx('移除')}
            </button>
          </div>
        )
      })}

      {task.alert}
      <Actions cancel={close} label={tx('保存设置')} disabled={task.pending} />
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
                <strong>{cash(plan[k], k === 'growth')}</strong>
              </div>
            ))}
        </div>
      )}
      {plan.stages.length > 0 && (
        <div className="stageBox">
          <b>{tx('阶段覆盖试算')}</b>
          <small>{tx('按使用年份分配 · 已覆盖 / 目标')}</small>
          {plan.stages.map((s, i) => (
            <div key={i} className="pair">
              <span>
                {s.year || tx('待定')} · {s.name}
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

function Goals({
  row,
  metrics,
  rev,
  compact,
}: {
  row: SpecialRow
  metrics: Metrics
  rev: number
  compact: boolean
}) {
  const plan = row.plan!
  const [current, edit] = useState<{ plan: Plan; rev: number }>()
  const goal = plan.goal
  const percent = +goal > 0 && row.total !== null ? (Number(row.total) / Number(goal)) * 100 : null
  const label = tx('设置{0}目标', row.name)
  return (
    <div className="sectionGoals">
      <div className="specialNumbers">
        {!metrics.hidden.includes('target') && (
          <div>
            <small>
              {metrics.labels.target}
              {plan.year ? tx(' · {0} 年', plan.year) : ''}
            </small>
            <strong>{goal ? cash(goal) : tx('未设置')}</strong>
          </div>
        )}
        {percent !== null && !metrics.hidden.includes('gap') && (
          <div>
            <small>{metrics.labels.gap}</small>
            <strong>{cash(plan.gap)}</strong>
          </div>
        )}
        <button type="button" className="quietAction" aria-label={label} onClick={() => edit({ plan, rev })}>
          <Target aria-hidden size={15} /> {goal ? tx('调整目标') : tx('设置目标')}
        </button>
      </div>
      {percent !== null && (
        <div className="specialProgress">
          <div className="meter grow">
            <i style={{ width: Math.max(0, Math.min(100, percent)) + '%' }} />
          </div>
          <small>{percentText(percent)}</small>
        </div>
      )}
      {!compact && <GoalProgress plan={plan} metrics={metrics} />}
      {current && (
        <Dialog large title={label} desc={tx('人民币')} close={() => edit(undefined)}>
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
  compact,
}: {
  row: SpecialRow
  defaults: Record<string, string>
  rev: number
  compact: boolean
}) {
  const { state, open } = useBook()
  const metrics = fieldMetrics(
    row,
    compact && row.kind === 'returns' ? { ...defaults, returnRate: '回报率' } : defaults,
  )
  const categories = row.categories.filter((key) => state.categoryOptions[key])
  const summary = row.kind === 'summary'
  const returns = row.kind === 'returns'
  const count = row.lines.length
  const single = count === 1
  const showTotal =
    !!categories.length && !single && (summary ? !metrics.hidden.includes('total') : count > 0)
  const totalLabel = summary && single && !metrics.hidden.includes('total') ? metrics.labels.total : undefined
  const lines = compact ? row.lines.slice(0, 3) : row.lines
  const details = !compact || !count
  const addAccount = () => open({ type: 'position', category: categories[0] })
  return (
    <section className={'panel specialPanel ' + row.kind + 'Panel'} aria-label={row.name}>
      <SpecialHeader
        row={row}
        compact={compact}
        subtitle={
          summary
            ? metrics.hidden.includes('count')
              ? ''
              : metrics.labels.count + ' ' + count
            : count > 1
              ? tx('{0} 个账户', count)
              : ''
        }
      />
      {showTotal && (
        <div className="specialSummary">
          <small>{summary ? metrics.labels.total : tx('账户合计')}</small>
          <strong>{row.total === null ? tx('待补报价') : cash(row.total)}</strong>
        </div>
      )}
      {!categories.length ? (
        <button
          type="button"
          className="quietAction emptySpecialAction"
          onClick={() => open({ type: 'special', id: row.id })}
        >
          <Settings2 size={16} />
          {tx('选择账户分类')}
        </button>
      ) : !count ? (
        <button
          className="quietAction emptySpecialAction"
          aria-label={tx('为{0}添加账户', row.name)}
          onClick={addAccount}
        >
          <Plus size={15} />
          {tx('添加账户')}
        </button>
      ) : null}
      {returns ? (
        <div className="storeReturns">
          {lines.map((line) => (
            <ReturnEntries
              key={line.id}
              row={line as ReturnLine}
              section={row.id}
              metrics={metrics}
              rev={rev}
              compact={compact}
              single={single}
            />
          ))}
        </div>
      ) : (
        (single || !compact || summary) &&
        !!count && (
          <div className="specialBalances">
            {lines.map((p) => (
              <SpecialBalance
                key={p.id}
                row={p}
                single={single}
                compact={compact}
                label={totalLabel}
                detail={p.checked}
              >
                {p.cny === null ? tx('待补报价') : cash(p.cny)}
              </SpecialBalance>
            ))}
          </div>
        )
      )}
      {!!row.plan && <Goals row={row} metrics={metrics} rev={rev} compact={compact} />}
      {row.budget && <CardBudget data={row.budget} section={row} metrics={metrics} compact={compact} />}
      <SpecialExtras row={row} />
      {details && !!categories.length && (
        <div className="specialLinks">
          <div className="categoryLinks">
            {categories.map((key) => (
              <button
                key={key}
                className="categoryLink"
                title={tx('管理分类')}
                aria-label={tx('管理分类 {0}', state.categoryOptions[key].name)}
                onClick={() => open({ type: 'categories', selected: key })}
              >
                {state.categoryOptions[key].name}
              </button>
            ))}
          </div>
          {!!count && (
            <button className="quietAction" aria-label={tx('为{0}添加账户', row.name)} onClick={addAccount}>
              <Plus size={15} />
              {tx('添加账户')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

export function Special({ selected }: { selected: string }) {
  const { state, scope } = useBook()
  const { data, error } = useResource<SpecialView>(
    'special?scope=' + encodeURIComponent(scope),
    valuationRevision(state),
  )
  const previous = useRef<string[] | undefined>(undefined)
  useEffect(() => {
    if (!data) return
    const ids = data.sections.map((r) => r.id)
    if (!selected && previous.current) {
      const added = ids.find((id) => !previous.current!.includes(id))
      if (added)
        document
          .querySelector('[data-module="' + CSS.escape(added) + '"]')
          ?.scrollIntoView({ block: 'nearest' })
    }
    previous.current = ids
  }, [data, selected])
  if (!data) return <Loading error={error} />
  if (!data.sections.length)
    return (
      <div className="panel specialEmpty">
        <Layers3 size={32} />
        <h2>{tx('创建第一个专项')}</h2>
      </div>
    )
  const visible = data.sections
    .map((row) => ({ ...row, name: portfolioName(row) }))
    .filter((row) => !selected || row.id === selected)
    .sort((a, b) => Number(b.id === presetId) - Number(a.id === presetId))
  return (
    <PageLayout page="special" className={selected ? 'specialDetail' : 'specialWall'}>
      {visible.map((row) => (
        <Module key={row.id} id={row.id} label={row.name}>
          {row.kind === 'crypto' ? (
            <CryptoInvestment
              key={scope}
              section={row}
              summary={row.summary!}
              rev={data.rev}
              defaults={data.fields.crypto}
              compact={!selected}
            />
          ) : (
            <SpecialPanel row={row} defaults={data.fields[row.kind]} rev={data.rev} compact={!selected} />
          )}
        </Module>
      ))}
    </PageLayout>
  )
}
