import { tx } from './i18n'
import { useState } from 'react'
import { RotateCcw, X, ChevronRight } from 'lucide-react'
import { cash, percentText } from './amounts'
import { dayLabels, useAnalysis } from './analysis'
import { PageLayout, Module } from './PageLayout'
import {
  Empty,
  Field,
  Note,
  Panel,
  Select,
  Tag,
  isCoin,
  offset,
  tone,
  useBook,
  usePagination,
} from './shared'
import { FlatAction } from './FlatAction'
import type { Scenario } from './types'

type Impact = {
  id: string
  before: string
  after: string
  cash: string
  change: string
  blocked: boolean
  market: string
  fx: string
}
type Forecast = {
  initial: string
  low: string
  gap: string
  first: string | null
  end: string
  optional: string
  redeem: boolean
  totals: Record<string, string>
  schedule: { due: string; kind: string; name: string; cny: string }[]
  timeline: { on: string; cash: string }[]
  pending: { name: string; reasons: string[] }[]
}
type Result = {
  beforeNet: string
  beforeCash: string
  net: string
  cash: string
  delta: string
  cashDelta: string
  percent: string | null
  ranking: Impact[]
  rounding: string
  forecast: Forecast | null
}
const initial: Scenario = {
  days: 30,
  expense: '',
  expenseDay: 30,
  delay: '',
  delayDays: 30,
  repay: '',
  repayDay: 0,
  redeem: false,
  crypto: 0,
  tokens: {},
  fx: {},
  accounts: {},
  institution: '',
}
type Edit = { form: Scenario; update: (patch: Partial<Scenario>) => void }

function Shock({
  label,
  value,
  change,
  remove,
}: {
  label: string
  value: number
  change: (n: number) => void
  remove?: () => void
}) {
  return (
    <div className="shock">
      <span>{label}</span>
      <input
        aria-label={tx('{0} 滑块', label)}
        type="range"
        min={-100}
        max={100}
        step={1}
        value={value}
        onChange={(e) => change(+e.target.value)}
      />
      <div>
        <input
          aria-label={tx('{0} 涨跌', label)}
          type="number"
          min={-100}
          max={1000}
          step="any"
          key={label}
          value={value}
          onChange={(e) => change(Math.min(1000, Math.max(-100, +e.target.value)))}
        />
        %
      </div>
      {remove ? <FlatAction label={tx('移除 {0}', label)} icon={X} onClick={remove} /> : <span />}
    </div>
  )
}
function Adjustments({
  form,
  update,
  kind,
  title,
  choices,
}: { kind: 'tokens' | 'fx' | 'accounts'; title: string; choices: Record<string, string> } & Edit) {
  const adjustments = form[kind]
  const available = Object.fromEntries(Object.entries(choices).filter(([id]) => !(id in adjustments)))
  function remove(id: string) {
    const copy = { ...adjustments }
    delete copy[id]
    update({ [kind]: copy })
  }
  if (!Object.keys(choices).length) return null
  return (
    <div className="scenarioGroup">
      {Object.entries(adjustments).map(([id, v]) => (
        <Shock
          key={id}
          label={choices[id] || '—'}
          value={v}
          change={(n) => update({ [kind]: { ...adjustments, [id]: n } })}
          remove={() => remove(id)}
        />
      ))}
      {!!Object.keys(available).length && (
        <Select
          name={title}
          value=""
          values={{ '': title, ...available }}
          onChange={(s) => {
            if (s) update({ [kind]: { ...adjustments, [s]: kind === 'fx' ? -5 : -10 } })
          }}
        />
      )}
    </div>
  )
}
function PriceConditions({ form, update }: Edit) {
  const { state, setScenario } = useBook()
  const assets = state.current.lines.filter((p) => p.sign > 0 && !p.transit && Number(p.value))
  const choices = Object.fromEntries(assets.map((p) => [p.id, p.name + ' · ' + p.unit]))
  const tokens = Object.fromEntries(assets.filter((p) => isCoin(state, p.unit)).map((p) => [p.unit, p.unit]))
  const fx = Object.fromEntries(
    state.current.lines
      .flatMap((p) => p.required)
      .filter((u) => !isCoin(state, u))
      .map((u) => [u, u + ' / CNY']),
  )
  const crypto = assets.some((p) => p.category === 'crypto')
  return (
    <Panel
      title={tx('价格与汇率')}
      action={
        <button className="link" onClick={() => setScenario()}>
          <RotateCcw size={15} />
          {tx('重置模拟')}
        </button>
      }
    >
      {crypto && (
        <>
          <div className="row wrap scenarioPresets">
            {[-30, -50].map((n) => (
              <button className="btn" key={n} onClick={() => update({ crypto: n, tokens: {} })}>
                Crypto {n}%
              </button>
            ))}
          </div>
          <Shock label={tx('全部 Crypto')} value={form.crypto} change={(n) => update({ crypto: n })} />
        </>
      )}
      <Adjustments form={form} update={update} kind="tokens" title={tx('添加单币变化')} choices={tokens} />
      <Adjustments form={form} update={update} kind="fx" title={tx('添加汇率变化')} choices={fx} />
      <Adjustments
        form={form}
        update={update}
        kind="accounts"
        title={tx('添加账户估值变化')}
        choices={choices}
      />
      <small>{tx('账户估值优先于单币，单币优先于全部 Crypto。汇率另计一次。')}</small>
    </Panel>
  )
}

function DayControl({
  label,
  days,
  max,
  set,
}: {
  label: string
  days: number
  max: number
  set: (days: number) => void
}) {
  const { state } = useBook()
  const start = state.today
  return (
    <Field label={label}>
      <input
        type="date"
        value={offset(start, days)}
        min={start}
        max={offset(start, max)}
        onChange={(e) => {
          const next = (Date.parse(e.target.value) - Date.parse(start)) / 86400000
          if (Number.isInteger(next) && next >= 0 && next <= max) set(next)
        }}
      />
    </Field>
  )
}
function CashConditions({ form, update }: Edit) {
  const { state } = useBook()
  const v = state.current
  const last = offset(v.on, form.days)
  const incomes = state.plans.filter(
    (p) => p.income && !p.cancelled && !p.done && p.due >= v.on && p.due <= last,
  )
  const debts = v.lines.filter((p) => p.sign < 0 && +p.value && (!p.due || p.due >= v.on))
  const institutions = [
    ...new Set(
      v.lines
        .filter((p) => p.sign > 0 && !p.transit && +p.value)
        .map((p) => state.analysis.institutions[p.id])
        .filter((n) => n && n !== '未填机构'),
    ),
  ]
  const due = debts.find((p) => p.id === form.repay)?.due
  const max = due ? Math.min(form.days, (Date.parse(due) - Date.parse(v.on)) / 86400000) : form.days
  return (
    <Panel
      title={tx('应急资金')}
      action={
        <Select
          name={tx('模拟期限')}
          values={dayLabels()}
          value={String(form.days)}
          onChange={(v) =>
            update({
              days: +v,
              expenseDay: form.expenseDay === form.days ? +v : Math.min(+v, form.expenseDay),
              repayDay: Math.min(+v, form.repayDay),
              delay: '',
            })
          }
        />
      }
    >
      <div className="formGrid">
        <Field label={tx('额外支出 · CNY')}>
          <input
            inputMode="decimal"
            value={form.expense}
            onChange={(e) => update({ expense: e.target.value.trim() })}
            placeholder="0.00"
          />
        </Field>
        <DayControl
          label={tx('支出日期')}
          days={form.expenseDay}
          max={form.days}
          set={(expenseDay) => update({ expenseDay })}
        />
        {!!institutions.length && (
          <Field label={tx('暂不可用的机构')} wide>
            <Select
              value={form.institution}
              values={{ '': tx('无'), ...Object.fromEntries(institutions.map((n) => [n, n])) }}
              onChange={(institution) => update({ institution })}
            />
          </Field>
        )}
        {!!incomes.length && (
          <Field label={tx('延迟收入')}>
            <Select
              value={form.delay}
              values={{
                '': tx('无'),
                ...Object.fromEntries(incomes.map((p) => [p.id, p.name + ' · ' + p.due])),
              }}
              onChange={(delay) => update({ delay })}
            />
          </Field>
        )}
        {form.delay && (
          <Field label={tx('延迟天数')}>
            <input
              type="number"
              min={0}
              max={365}
              value={form.delayDays}
              onChange={(e) => update({ delayDays: Math.min(365, Math.max(0, Math.floor(+e.target.value))) })}
            />
          </Field>
        )}
        {!!debts.length && (
          <Field label={tx('提前偿还')}>
            <Select
              value={form.repay}
              values={{
                '': tx('无'),
                ...Object.fromEntries(debts.map((p) => [p.id, p.name + ' · ' + cash(p.cny)])),
              }}
              onChange={(repay) => update({ repay, repayDay: 0 })}
            />
          </Field>
        )}
        {form.repay && (
          <DayControl
            label={tx('还款日期')}
            max={max}
            days={form.repayDay}
            set={(repayDay) => update({ repayDay })}
          />
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={form.redeem} onChange={(e) => update({ redeem: e.target.checked })} />
        {tx('计入可主动赎回的理财')}
      </label>
    </Panel>
  )
}

function Impacts({ result }: { result: Result }) {
  const { state, open } = useBook()
  const lines = new Map(state.current.lines.map((p) => [p.id, p]))
  const { items, controls } = usePagination(result.ranking, 8)
  const [detail, show] = useState('')
  return (
    <Panel title={tx('账户影响排名')}>
      {!items.length && <Empty title={tx('当前条件没有影响账户')} />}
      {items.map((r) => {
        const p = lines.get(r.id)
        return (
          p && (
            <div key={r.id}>
              <button
                className="analysisLine"
                type="button"
                aria-expanded={detail === r.id}
                onClick={() => show(r.id === detail ? '' : r.id)}
              >
                <span>
                  {p.name}
                  <small>
                    {r.blocked ? tx('机构暂不可用 · ') : ''}
                    {cash(r.before)} → {cash(r.after)}
                  </small>
                </span>
                <b className={tone(r.change)}>{cash(r.change, true)}</b>
                <ChevronRight size={15} />
              </button>
              {detail === r.id && (
                <div className="impactDetail">
                  <span>
                    {tx('价格')} {percentText(r.market, true)}
                  </span>
                  <span>
                    {tx('汇率')} {percentText(r.fx, true)}
                  </span>
                  <span>
                    {tx('自由现金')} {cash(r.cash, true)}
                  </span>
                  {!p.transit && (
                    <button className="link" onClick={() => open({ type: 'detail', id: r.id })}>
                      {tx('账户详情')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        )
      })}
      {controls}
      {+result.rounding !== 0 && (
        <small>
          {tx('分项舍入差额')} {cash(result.rounding, true)}
        </small>
      )}
    </Panel>
  )
}
function CashResult({ value: r }: { value: Forecast }) {
  const changes: Record<string, string> = {
    maturity: '确定到期',
    income: '计划收入',
    expense: '计划支出',
    debt: '到期负债',
  }
  const end = new Map(r.timeline.map((x) => [x.on, x.cash]))
  const { state } = useBook()
  const day = (s: string) => (s < state.today ? state.today : s)
  return (
    <Panel
      title={tx('现金预测')}
      action={<Tag kind={r.first ? 'warn' : 'ok'}>{r.first ? tx('资金有缺口') : tx('未出现缺口')}</Tag>}
    >
      <div className="analysisStats">
        <div>
          <small>{tx('最低现金余额')}</small>
          <strong className={+r.low < 0 ? 'negative' : ''}>{cash(r.low)}</strong>
        </div>
        <div>
          <small>{tx('首次缺口')}</small>
          <strong>{r.first || '—'}</strong>
        </div>
        <div>
          <small>{tx('需额外筹集')}</small>
          <strong>{cash(r.gap)}</strong>
        </div>
        <div>
          <small>{tx('期末现金')}</small>
          <strong>{cash(r.end)}</strong>
        </div>
      </div>
      <div className="forecastTotals">
        <span>
          {tx('起始自由现金')} <b>{cash(r.initial)}</b>
        </span>
        {Object.entries(r.totals).map(([k, v]) => (
          <span key={k}>
            {tx(changes[k])} <b>{cash(v, true)}</b>
          </span>
        ))}
        <span>
          {tx('可主动赎回')}
          {r.redeem ? tx(' · 已计入') : tx(' · 未计入')} <b>{cash(r.optional)}</b>
        </span>
      </div>
      {!!r.schedule.length && (
        <details>
          <summary>{tx('查看现金明细')}</summary>
          {r.schedule.map((e, i) => {
            const due = day(e.due)
            return (
              <div className="pair" key={i}>
                <span>
                  {e.name}
                  <small>{e.due}</small>
                </span>
                <span>
                  {cash(e.cny, true)}
                  {(i + 1 === r.schedule.length || day(r.schedule[i + 1].due) !== due) && (
                    <small>
                      {tx('当日余额')} {cash(end.get(due))}
                    </small>
                  )}
                </span>
              </div>
            )
          })}
        </details>
      )}
      {!!r.pending.length && (
        <details className="negative">
          <summary>
            {tx('未计入')} {r.pending.length} {tx('项待核资金')}
          </summary>
          {r.pending.map((p, i) => (
            <p key={i}>
              {p.name} · {p.reasons.map((s) => tx(s)).join(tx('、'))}
            </p>
          ))}
        </details>
      )}
    </Panel>
  )
}
export function ScenarioPage() {
  const { scenario, setScenario, state, go } = useBook()
  const form = scenario ?? initial
  const update = (patch: Partial<Scenario>) => setScenario({ ...form, ...patch })
  const view = state.current
  const { data, error } = useAnalysis<Result>(
    view.missing.length ? null : { mode: 'scenario', scenario: form },
    100,
  )
  if (view.missing.length)
    return (
      <Empty
        title={tx('补齐报价后可模拟')}
        desc={view.missing.join(tx('、'))}
        action={
          <button className="link" onClick={() => go('markets')}>
            {tx('行情中心')}
          </button>
        }
      />
    )
  if (!view.lines.length) return <Empty title={tx('暂无可模拟的账户')} />
  return (
    <PageLayout page="insights.scenario">
      <Module id="summary" label={tx('模拟结果')}>
        <section className="panel trialSummary" aria-live="polite">
          <div className="row spaced wrap">
            <h2>{tx('模拟结果')}</h2>
            <Tag>{tx('本机试算 · 不改账本')}</Tag>
          </div>
          {error ? (
            <Note warn>{error}</Note>
          ) : (
            <div className="analysisStats">
              <div>
                <small>{tx('模拟净资产')}</small>
                <strong>{cash(data?.net)}</strong>
                <small>
                  {tx('原值')} {cash(view.net)}
                </small>
              </div>
              <div>
                <small>{tx('净资产变化')}</small>
                <strong className={tone(data?.delta ?? 0)}>{cash(data?.delta, true)}</strong>
                <small>{percentText(data?.percent, true)}</small>
              </div>
              <div>
                <small>{tx('模拟自由现金')}</small>
                <strong>{cash(data?.cash)}</strong>
                <small>
                  {tx('原值')} {cash(view.cash)}
                </small>
              </div>
              <div>
                <small>{tx('自由现金变化')}</small>
                <strong className={tone(data?.cashDelta ?? 0)}>{cash(data?.cashDelta, true)}</strong>
              </div>
            </div>
          )}
        </section>
      </Module>
      <Module id="prices" label={tx('价格与汇率')} pair="conditions">
        <PriceConditions form={form} update={update} />
      </Module>
      {view.scope !== 'edu' && (
        <Module id="cash" label={tx('应急资金')} pair="conditions">
          <CashConditions form={form} update={update} />
        </Module>
      )}
      {data?.forecast && (
        <Module id="forecast" label={tx('现金预测')}>
          <CashResult value={data.forecast} />
        </Module>
      )}
      {data && (
        <Module id="ranking" label={tx('账户影响排名')}>
          <Impacts result={data} />
        </Module>
      )}
    </PageLayout>
  )
}
