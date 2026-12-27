import { tx } from './i18n'
import { cash, qty, hasSubcent } from './amounts'
import { Pencil, Ban, ArrowUpRight } from 'lucide-react'
import { FlatAction } from './FlatAction'
import { useState } from 'react'
import { Module, PageLayout } from './PageLayout'
import { SourceItem } from './ReportLookup'
import { memberOptions } from './accountFields'
import { pendingRow } from './reportSources'
import type { Plan } from './types'
import {
  useBook,
  Field,
  Select,
  Dialog,
  Actions,
  Tag,
  Tabs,
  Panel,
  Empty,
  Note,
  useTask,
  useEditGuard,
  tone,
  balance,
} from './shared'

function planFields(plan: Plan) {
  const { name, amount, income, due, book = 'main' } = plan
  return { name, amount, income, due, book }
}

export function PaymentEdit({ plan, cancel = false }: { plan?: Plan; cancel?: boolean }) {
  const { mutate, open, state } = useBook(),
    task = useTask()
  const combined = state.current.scope === 'family'
  const owners = combined ? memberOptions(state) : state.owners
  const [original, reset] = useState(plan)
  const [form, set] = useState(() =>
    plan
      ? planFields(plan)
      : {
          book: combined ? state.members[0] : state.current.scope,
          due: state.today,
          name: '',
          amount: '',
          income: false,
        },
  )
  const [initial] = useState(form)
  const base = original ? planFields(original) : initial
  const { dismiss } = useEditGuard(
    !cancel && (Object.keys(base) as (keyof typeof base)[]).some((key) => form[key] !== base[key]),
  )
  const latest = original && state.plans.find((p) => p.id === original.id)
  const stale =
    !!original &&
    (!latest ||
      original.done !== latest.done ||
      original.cancelled !== latest.cancelled ||
      original.name !== latest.name ||
      original.due !== latest.due ||
      original.amount !== latest.amount ||
      original.income !== latest.income ||
      original.book !== latest.book)
  const unavailable = !owners[form.book]
  const warning = stale ? (
    <Note warn>
      {!latest
        ? tx('这笔计划已不在当前账本范围，请关闭后重新选择。')
        : cancel
          ? tx('这笔计划已有新修改，请关闭后重新核对再取消。')
          : tx('这笔计划已有新修改。载入最新计划会替换当前填写的内容。')}
      {latest && !cancel && (
        <button
          type="button"
          className="link"
          onClick={() => {
            set(planFields(latest))
            reset(latest)
            task.fail('')
          }}
        >
          {tx('载入最新计划')}
        </button>
      )}
    </Note>
  ) : unavailable ? (
    <Note warn>{tx('所属账本已变化，请重新选择。')}</Note>
  ) : null
  const cancelling = cancel && original
  const submit = task.submit(async () => {
    if (stale || unavailable) return
    if (cancelling) {
      await mutate(
        'plan',
        { id: original.id, action: 'cancel', confirm: true },
        tx('计划已取消，可在其他收支计划中恢复'),
      )
    } else {
      await mutate(
        'plan',
        original ? { ...form, id: original.id, action: 'edit' } : form,
        original ? tx('收支计划已更新') : tx('已添加收支计划'),
      )
    }
    open(null)
  })
  const actions = (
    <>
      {warning || task.alert}
      <Actions
        label={cancelling ? tx('确认取消计划') : original ? tx('保存计划') : tx('添加计划')}
        cancelLabel={cancelling ? tx('保留计划') : undefined}
        cancel={dismiss}
        disabled={task.pending || stale || unavailable}
      />
    </>
  )
  if (cancelling)
    return (
      <Dialog title={tx('取消收支计划')}>
        <form className="stack compact" onSubmit={submit}>
          <div className="pair planSummary">
            <div className="grow">
              <b>{original.name}</b>
              <small>
                {state.bookNames[form.book]} · {original.due}
              </small>
            </div>
            <strong>{cash((original.income ? '' : '-') + original.amount, true)}</strong>
          </div>
          <Note>{tx('取消后将移出余额预测，实际余额不会变化。可在「其他收支计划」中恢复。')}</Note>
          {actions}
        </form>
      </Dialog>
    )
  return (
    <Dialog
      title={original ? tx('编辑收支计划') : tx('新增收支计划')}
      close={dismiss}
      desc={original ? tx('仅调整余额预测，不会修改账户余额。') : tx('已入账的应收应付无需重复添加。')}
    >
      <form onSubmit={submit}>
        <div className="formGrid">
          <Field label={tx('名称')} wide>
            <input
              required
              autoFocus
              maxLength={120}
              value={form.name}
              onChange={(e) => set({ ...form, name: e.target.value })}
            />
          </Field>
          {combined && (
            <Field label={tx('所属账本')} wide>
              <Select
                name={tx('所属账本')}
                value={form.book}
                values={owners}
                onChange={(book) => set({ ...form, book })}
              />
            </Field>
          )}
          <Field label={tx('预计日期')}>
            <input
              required
              type="date"
              value={form.due}
              onChange={(e) => set({ ...form, due: e.target.value })}
            />
          </Field>
          <Field label={tx('金额 CNY')}>
            <input
              required
              inputMode="decimal"
              placeholder={tx('正数，最多两位小数')}
              value={form.amount}
              onChange={(e) => set({ ...form, amount: e.target.value })}
            />
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={form.income}
              onChange={(e) => set({ ...form, income: e.target.checked })}
            />
            {tx('预计收入（不勾选为支出）')}
          </label>
        </div>
        {original && hasSubcent(original.amount) && (
          <Note warn>{tx('原计划金额超过两位小数，预测沿用逐笔四舍五入。请核实并改为精确到分的金额。')}</Note>
        )}
        {(original?.done || original?.cancelled) && (
          <Note>
            {tx('保存后仍为')}
            {original.cancelled ? tx('已取消') : tx('已完成')}
            {tx('，不会重新计入预测。')}
          </Note>
        )}
        {actions}
      </form>
    </Dialog>
  )
}

export function Plans() {
  const { state, mutate, open } = useBook()
  const task = useTask()
  const [period, choose] = useState(String(state.liquidity[0].days))
  const periods = Object.fromEntries(state.liquidity.map(({ days }) => [days, tx('{0} 天', days)]))
  const x = state.liquidity.find((flow) => String(flow.days) === period) ?? state.liquidity[0]
  const plans = new Map(state.plans.map((p) => [p.id, p]))
  const included = new Set(x.schedule.map((row) => row.planId))
  const positions = new Map(state.current.lines.map((p) => [p.id, p]))
  for (const r of x.pending) if (r.planId) included.add(r.planId)
  const other = state.plans
    .filter((p) => !included.has(p.id))
    .sort(
      (a, b) =>
        Number(!!(a.done || a.cancelled)) - Number(!!(b.done || b.cancelled)) || a.due.localeCompare(b.due),
    )
  const closings = new Map(x.timeline.map((t) => [t.on, t.cash]))
  const postingDay = (due: string) => (due < state.today ? state.today : due)
  function planAction(plan: Plan) {
    const { id, done, cancelled } = plan
    return (
      <div className="planActions">
        <FlatAction
          icon={Pencil}
          label={tx('编辑计划 {0}', plan.name)}
          title={tx('编辑计划')}
          disabled={task.pending}
          onClick={() => open({ type: 'payment', plan })}
        />
        <button
          className="link"
          disabled={task.pending}
          onClick={() =>
            task.run(() =>
              cancelled
                ? mutate('plan', { id, action: 'restore' }, tx('已恢复计划'))
                : mutate('plan', { id, done: !done }, done ? tx('已重新安排') : tx('已标为完成')),
            )
          }
        >
          {cancelled ? tx('恢复计划') : done ? tx('重新安排') : tx('标为完成')}
        </button>
        {!done && !cancelled && (
          <FlatAction
            icon={Ban}
            label={tx('取消计划 {0}', plan.name)}
            title={tx('取消计划')}
            disabled={task.pending}
            onClick={() => open({ type: 'payment', plan, cancel: true })}
          />
        )}
      </div>
    )
  }
  return (
    <PageLayout page="payments">
      <Module id="forecast" label={tx('余额预测')}>
        <Panel title={tx('余额预测')} action={<Tabs value={period} items={periods} onChange={choose} />}>
          <div className="cashStrip">
            <div>
              <small>{tx('当前自由现金')}</small>
              <strong>{cash(x.initial)}</strong>
            </div>
            <div>
              <small>{tx('区间最低余额')}</small>
              <strong className={+x.low < 0 ? 'negative' : ''}>{cash(x.low)}</strong>
            </div>
            <div>
              <small>{tx('预计期末余额')}</small>
              <strong>{cash(x.end)}</strong>
            </div>
            <div>
              <small>{tx('最大缺口')}</small>
              <strong className={+x.gap > 0 ? 'negative' : ''}>{cash(x.gap)}</strong>
            </div>
          </div>
          {x.first && (
            <Note warn>
              {x.first} {tx('首次出现缺口')}
            </Note>
          )}
          {state.current.missing.length > 0 && (
            <Note warn>
              {tx('缺少')} {state.current.missing.join(tx('、'))} {tx('报价，预测仅供参考。')}
            </Note>
          )}
        </Panel>
      </Module>
      <Module id="schedule" label={tx('到期收支')}>
        <Panel title={tx('到期收支')} className="arrival">
          {x.schedule.length ? (
            <div className="paymentList">
              <div className="paymentRow paymentHead" aria-hidden="true">
                <span>{tx('到期日')}</span>
                <span>{tx('项目')}</span>
                <span>{tx('收支金额')}</span>
                <span>{tx('当日预计余额')}</span>
                <span>{tx('操作')}</span>
              </div>
              {x.schedule.map((r, i) => {
                const day = postingDay(r.due)
                const closing =
                  i + 1 === x.schedule.length || postingDay(x.schedule[i + 1].due) !== day
                    ? closings.get(day)
                    : undefined
                return (
                  <div className="paymentRow" key={r.planId || r.position}>
                    <time dateTime={r.due}>
                      {r.due}
                      {r.due < state.today && <Tag kind="warn">{tx('逾期')}</Tag>}
                    </time>
                    <div>
                      <b>{r.name}</b>
                      <small>
                        {state.current.scope === 'family' && state.bookNames[r.book] + ' · '}
                        {r.planId ? tx('收支计划') : tx('账户到期')}
                      </small>
                    </div>
                    <div>
                      <strong className={tone(r.cny)}>{cash(r.cny, true)}</strong>
                      {r.unit !== 'CNY' && (
                        <small>
                          {balance(state, r.value, r.unit)} {r.unit}
                        </small>
                      )}
                      {r.planId && hasSubcent(r.value) && (
                        <small>
                          {tx('原填')} {qty(r.value)} {tx('元，预测四舍五入到分')}
                        </small>
                      )}
                    </div>
                    <div className="paymentBalance">
                      {closing !== undefined && (
                        <>
                          <small>{tx('当日预计余额')}</small>
                          <b className={+closing < 0 ? 'negative' : ''}>{cash(closing)}</b>
                        </>
                      )}
                    </div>
                    <div className="paymentAction">
                      {r.planId
                        ? planAction(plans.get(r.planId)!)
                        : r.position && (
                            <FlatAction
                              icon={ArrowUpRight}
                              label={tx('查看账户')}
                              onClick={() => open({ type: 'detail', id: r.position! })}
                            />
                          )}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <Empty title={tx('期间没有已知到期款项')} />
          )}
          {!!x.pending.length && (
            <details className="otherPlans pendingCash" open>
              <summary>
                {tx('未计入')} {x.pending.length} {tx('项待核款项')}
              </summary>
              {x.pending.map((r) => {
                const account = r.position && positions.get(r.position)
                if (account)
                  return (
                    <SourceItem key={account.id} row={pendingRow(state, account, r)} showAmount={false} />
                  )
                const plan = r.planId && plans.get(r.planId)
                return (
                  plan && (
                    <div key={plan.id} className="pair">
                      <div className="grow">
                        <b>{plan.name}</b>
                        <small>
                          {state.bookNames[r.book]} · {r.due} · {r.reasons.map((s) => tx(s)).join(' · ')}
                        </small>
                      </div>
                      <strong>{cash(plan.amount, true)}</strong>
                      {planAction(plan)}
                    </div>
                  )
                )
              })}
            </details>
          )}
          {!!other.length && (
            <details className="otherPlans">
              <summary>
                {tx('其他收支计划 ·')} {other.length}
              </summary>
              {other.map((p) => (
                <div key={p.id} className="pair">
                  <div className="grow">
                    <b>{p.name}</b>
                    <small>
                      {p.due} ·{' '}
                      {p.cancelled
                        ? tx('已取消')
                        : p.done
                          ? tx('已完成')
                          : p.due < state.today
                            ? tx('逾期待核')
                            : tx('预测期外')}
                      {state.current.scope === 'family' && ' · ' + state.bookNames[p.book || 'main']}
                    </small>
                  </div>
                  <div>
                    <strong>{cash((p.income ? '' : '-') + p.amount, true)}</strong>
                    {hasSubcent(p.amount) && (
                      <small>
                        {tx('原填')} {qty(p.amount)} {tx('元')}
                      </small>
                    )}
                  </div>
                  {planAction(p)}
                </div>
              ))}
            </details>
          )}
          {task.alert}
        </Panel>
      </Module>
    </PageLayout>
  )
}
