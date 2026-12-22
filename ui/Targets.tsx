import { useState } from 'react'
import { useResource } from './useResource'
import { Field, Actions, Dialog, Note, Loading, cash, fmt, UnitAmount, useTask, useBook } from './shared'
import type { Line } from './types'

type Stage = { name: string; year: string; amount: string; funded?: string | null }
export type Plan = {
  year: string
  paid: string
  spent: string
  stages: Stage[]
  auto: boolean
  gap: string | null
  growth: string | null
}
export type StoreLine = Line & { remaining: string; returnAmount: string | null; returnRate: string | null }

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

export function EducationProgress({ plan }: { plan: Plan }) {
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

export function StoreReturns({ rows }: { rows: StoreLine[] }) {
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
