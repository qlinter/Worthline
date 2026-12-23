import { useState } from 'react'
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
  cash,
  qty,
  useTask,
  tone,
} from './shared'

export function PaymentEdit() {
  const { mutate, open, state } = useBook(),
    task = useTask()
  const combined = state.current.scope === 'family'
  const owners = combined
    ? Object.fromEntries(state.members.map((k) => [k, state.bookNames[k]]))
    : state.owners
  const [form, set] = useState({
    book: combined ? state.members[0] : state.current.scope,
    due: state.today,
    name: '',
    amount: '',
    income: false,
  })
  return (
    <Dialog title="新增收支计划" desc="已入账的应收应付无需重复添加。">
      <form
        onSubmit={task.submit(async () => {
          await mutate('plan', form, '已添加收支计划')
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label="名称" wide>
            <input
              required
              autoFocus
              value={form.name}
              onChange={(e) => set({ ...form, name: e.target.value })}
            />
          </Field>
          {combined && (
            <Field label="所属账本" wide>
              <Select
                name="所属账本"
                value={form.book}
                values={owners}
                onChange={(book) => set({ ...form, book })}
              />
            </Field>
          )}
          <Field label="预计日期">
            <input
              required
              type="date"
              value={form.due}
              onChange={(e) => set({ ...form, due: e.target.value })}
            />
          </Field>
          <Field label="金额 CNY">
            <input
              required
              inputMode="decimal"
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
            确定入账（默认支出）
          </label>
        </div>
        {task.alert}
        <Actions label="添加计划" />
      </form>
    </Dialog>
  )
}

export function Plans() {
  const { state, mutate, open } = useBook()
  const task = useTask()
  const [period, choose] = useState('30')
  const x = state.liquidity[period === '30' ? 0 : 1]
  const included = new Set(x.schedule.map((row) => row.planId))
  const other = state.plans
    .filter((p) => !included.has(p.id))
    .sort((a, b) => Number(a.done) - Number(b.done) || a.due.localeCompare(b.due))
  const closings = new Map(x.timeline.map((t) => [t.on, t.cash]))
  const postingDay = (due: string) => (due < state.today ? state.today : due)
  function planAction(id: string, done: boolean) {
    return (
      <button
        className="link"
        disabled={task.pending}
        onClick={() =>
          task.run(() => mutate('plan', { id, done: !done }, done ? '已重新安排' : '已标为完成'))
        }
      >
        {done ? '重新安排' : '标为完成'}
      </button>
    )
  }
  return (
    <div className="stack paymentPage">
      <Panel
        title="余额预测"
        action={<Tabs value={period} items={{ 30: '30 天', 90: '90 天' }} onChange={choose} />}
      >
        <div className="cashStrip">
          <div>
            <small>当前自由现金</small>
            <strong>{cash(x.initial)}</strong>
          </div>
          <div>
            <small>区间最低余额</small>
            <strong className={+x.low < 0 ? 'negative' : ''}>{cash(x.low)}</strong>
          </div>
          <div>
            <small>预计期末余额</small>
            <strong>{cash(x.end)}</strong>
          </div>
          <div>
            <small>最大缺口</small>
            <strong className={+x.gap > 0 ? 'negative' : ''}>{cash(x.gap)}</strong>
          </div>
        </div>
        {x.first && <Note warn>{x.first} 首次出现缺口</Note>}
        {state.current.missing.length > 0 && (
          <Note warn>缺少 {state.current.missing.join('、')} 报价，预测仅供参考。</Note>
        )}
      </Panel>
      <Panel title="到期收支" className="arrival">
        {x.schedule.length ? (
          <div className="paymentList">
            <div className="paymentRow paymentHead" aria-hidden="true">
              <span>到期日</span>
              <span>项目</span>
              <span>收支金额</span>
              <span>当日预计余额</span>
              <span>操作</span>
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
                    {r.due < state.today && <Tag kind="warn">逾期</Tag>}
                  </time>
                  <div className="paymentName">
                    <b>{r.name}</b>
                    <small>
                      {state.current.scope === 'family' && state.bookNames[r.book] + ' · '}
                      {r.planId ? '收支计划' : '账户到期'}
                    </small>
                  </div>
                  <div className="paymentAmount">
                    <strong className={tone(r.cny)}>{cash(r.cny, 2, true)}</strong>
                    {r.unit !== 'CNY' && (
                      <small>
                        {qty(r.value)} {r.unit}
                      </small>
                    )}
                  </div>
                  <div className="paymentBalance">
                    {closing !== undefined && (
                      <>
                        <small>当日预计余额</small>
                        <b className={+closing < 0 ? 'negative' : ''}>{cash(closing)}</b>
                      </>
                    )}
                  </div>
                  <div className="paymentAction">
                    {r.planId
                      ? planAction(r.planId, false)
                      : r.position && (
                          <button className="link" onClick={() => open({ type: 'detail', id: r.position! })}>
                            查看账户
                          </button>
                        )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <Empty title="期间没有已知到期款项" />
        )}
        {!!x.unknown.length && (
          <p className="small muted topSpace">
            未计入 {x.unknown.length} 项待核款项{' · ' + x.unknown.join('、')}
          </p>
        )}
        {!!other.length && (
          <details className="otherPlans">
            <summary>其他收支计划 · {other.length}</summary>
            {other.map((p) => (
              <div key={p.id} className="pair">
                <div className="grow">
                  <b>{p.name}</b>
                  <small>
                    {p.due} · {p.done ? '已完成' : p.due < state.today ? '逾期待核' : '预测期外'}
                    {state.current.scope === 'family' && ' · ' + state.bookNames[p.book || 'main']}
                  </small>
                </div>
                <strong>{cash(+p.amount * (p.income ? 1 : -1), 2, true)}</strong>
                {planAction(p.id, p.done)}
              </div>
            ))}
          </details>
        )}
        {task.alert}
      </Panel>
    </div>
  )
}
