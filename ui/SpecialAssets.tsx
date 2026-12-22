import { useState } from 'react'
import { useResource } from './useResource'
import {
  Field,
  Actions,
  Dialog,
  Note,
  Loading,
  cash,
  fmt,
  UnitAmount,
  useTask,
  useBook,
  Panel,
  Empty,
  scopes,
} from './shared'
import type { Line } from './types'
import { ChevronRight, Plus } from 'lucide-react'
import { CardBudget, type CardBudgetSummary } from './CardBudget'

type Stage = { name: string; year: string; amount: string; funded?: string | null }
type Plan = {
  year: string
  paid: string
  spent: string
  stages: Stage[]
  auto: boolean
  gap: string | null
  growth: string | null
}
type StoreLine = Line & { remaining: string; returnAmount: string | null; returnRate: string | null }

export function Goals() {
  const { data, error } = useResource<{ plan: Plan }>('special')
  return (
    <Dialog large title="设置教育基金目标" desc="单位 · 人民币">
      {error ? <Note warn>{error}</Note> : data ? <GoalForm initial={data.plan} /> : <Loading />}
    </Dialog>
  )
}

function GoalForm({ initial }: { initial: Plan }) {
  const { state, mutate, open } = useBook()
  const [plan, set] = useState(initial)
  const [goal, total] = useState(initial.auto ? '' : state.settings.goal)
  const task = useTask()
  return (
    <form
      className="stack"
      onSubmit={task.submit(async () => {
        await mutate('settings', { goal, education: plan }, '教育基金目标已保存')
        open(null)
      })}
    >
      <div className="formGrid">
        <Field label="教育基金目标" hint="留空自动合计子目标">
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
        <h3>子女或阶段目标</h3>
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
      <Actions label="保存设置" disabled={task.pending} />
    </form>
  )
}

function EducationProgress({ plan }: { plan: Plan }) {
  return (
    <>
      {plan.paid !== '' && (
        <div className="insightStats">
          <div>
            <small>累计投入</small>
            <strong>{cash(plan.paid)}</strong>
          </div>
          <div>
            <small>已使用</small>
            <strong>{cash(plan.spent)}</strong>
          </div>
          <div>
            <small title="现值 + 已使用 − 累计投入">累计净变化</small>
            <strong>{cash(plan.growth, 2, true)}</strong>
          </div>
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

function StoreReturns({ rows }: { rows: StoreLine[] }) {
  const { open } = useBook()
  return (
    <div className="stack storeReturns">
      {rows.map((p) => (
        <div key={p.id} className="stageBox">
          <div className="row spaced wrap">
            <button className="textBtn" onClick={() => open({ type: 'detail', id: p.id })}>
              <b>{p.name}</b>
            </button>
            <button className="link" onClick={() => open({ type: 'position', id: p.id })}>
              更新经营回报
            </button>
          </div>
          <div className="insightStats">
            {[
              ['累计投入', p.cost],
              ['已收分红', p.dividends || '0'],
              ['已收回本金', p.capitalBack || '0'],
              ['剩余成本', p.remaining],
              ['本人权益', p.value],
              ['累计回报', p.returnAmount],
            ].map(([label, value]) => (
              <div key={label}>
                <small>{label}</small>
                <strong>
                  <UnitAmount value={value} unit={p.unit} />
                </strong>
              </div>
            ))}
          </div>
          <div className="pair">
            <span>累计回报率</span>
            <b>{p.returnRate === null ? '待补投入' : fmt(p.returnRate, 2, true) + '%'}</b>
          </div>
          <div className="row wrap spaced storeMeta">
            <small>
              持股 {+p.equity ? p.equity + '%' : '未登记'} · 最近分红 {p.dividendOn || '未登记'}
            </small>
            <small>
              核对日 {p.checked} · 折合 {cash(p.cny)}
            </small>
          </div>
          {(p.basis || p.note) && <small>估值依据 · {p.basis || p.note}</small>}
        </div>
      ))}
    </div>
  )
}

type SpecialView = {
  budget: CardBudgetSummary
  education: Line[]
  educationTotal: string | null
  pending: boolean
  plan: Plan
  stores: StoreLine[]
  cards: Line[]
  cardTotal: string | null
}

export function Special() {
  const { state, open } = useBook()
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
  const { education: edu, educationTotal: education, stores, cards } = data
  const goal = +state.settings.goal
  const percent = goal > 0 && education !== null ? (Number(education) / goal) * 100 : null
  const list = (lines: Line[], allocation = false) => (
    <div className="entryList">
      {lines.map((p) => (
        <button key={p.id} disabled={p.transit} onClick={() => open({ type: 'detail', id: p.id })}>
          <div className="grow">
            <b>{p.name}</b>
            <small>
              {allocation
                ? p.book === 'edu'
                  ? p.pendingOwner
                    ? '归属待核'
                    : '独立账户'
                  : '个人划拨 ' + p.share + '%'
                : (p.categoryLabel || p.category) + ' · ' + p.checked}
            </small>
          </div>
          <strong>{p.cny === null ? '缺价' : cash(p.sign < 0 ? '-' + p.cny : p.cny)}</strong>
          {!p.transit && <ChevronRight size={15} />}
        </button>
      ))}
    </div>
  )
  return (
    <div className="stack specialPage">
      {data.pending && <Note warn>教育基金归属待核，合计为试算。</Note>}
      <div className="split specialBalances">
        <Panel
          title={scopes.edu}
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '证券基金' })}>
              新增账户
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>基金现值</small>
            <strong>{education === null ? '待补报价' : cash(education)}</strong>
          </div>
          {percent !== null ? (
            <div className="goalProgress">
              <div className="row wrap spaced">
                <span>
                  目标 {cash(goal, 0)}
                  {data.plan.year && ' · ' + data.plan.year + ' 年'}
                </span>
                <b>{fmt(percent, 1)}%</b>
              </div>
              <div className="progressBar">
                <i style={{ width: Math.max(0, Math.min(100, percent)) + '%' }} />
              </div>
              {data.plan.gap !== null && (
                <div className="row wrap spaced">
                  <span>目标缺口</span>
                  <b>{cash(data.plan.gap)}</b>
                </div>
              )}
            </div>
          ) : goal ? (
            <small>待补报价</small>
          ) : null}
          {percent === null && data.plan.year && <small>预计使用年份 · {data.plan.year}</small>}
          <EducationProgress plan={data.plan} />
          {list(edu, true)}
        </Panel>
        <Panel
          title="球星卡账户"
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '球星卡' })}>
              添加账户
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>账户总估值 · 计入总资产</small>
            <strong>{data.cardTotal === null ? '待补报价' : cash(data.cardTotal)}</strong>
          </div>
          <div className="entryList">
            {cards.map((p) => (
              <div key={p.id} className="cardBalance">
                <button className="grow textBtn" onClick={() => open({ type: 'detail', id: p.id })}>
                  {p.name}
                  <small>
                    {scopes[p.book]} · {p.checked}
                  </small>
                </button>
                <strong>
                  <UnitAmount value={p.base} unit={p.unit} />
                </strong>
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
        </Panel>
      </div>
      <CardBudget data={data.budget} />
      <Panel
        title="门店权益"
        action={
          <button className="link" onClick={() => open({ type: 'position', category: '门店权益' })}>
            新增门店
            <Plus size={14} />
          </button>
        }
      >
        {stores.length ? <StoreReturns rows={stores} /> : <Empty title="暂无门店" />}
      </Panel>
    </div>
  )
}
