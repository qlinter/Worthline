import { useState } from 'react'
import { Plus } from 'lucide-react'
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
  More,
  tone,
  shortDate,
} from './shared'

export function Arrival({ short = false }: { short?: boolean }) {
  const { state, open } = useBook()
  const [n, set] = useState('30'),
    x = state.liquidity[n === '30' ? 0 : 1]
  return (
    <Panel
      className="arrival"
      title="资金安排"
      action={<Tabs value={n} items={{ 30: '30 天', 90: '90 天' }} onChange={set} />}
    >
      {state.current.missing.length > 0 && <p className="small negative">有持仓缺价，资金安排仅供参考。</p>}

      <div className="cashStrip">
        <div>
          <small>区间最低余额</small>
          <strong className={+x.low < 0 ? 'negative' : ''}>{cash(x.low)}</strong>
        </div>
        <div>
          <small>预计期末</small>
          <strong>{cash(x.end)}</strong>
        </div>
      </div>
      {x.first && (
        <Note warn>
          {x.first} 首次出现缺口，区间最大缺口 {cash(x.gap)}
        </Note>
      )}
      {x.schedule.length ? (
        <div className="entryList">
          {x.schedule.slice(0, short ? 4 : undefined).map((r, i) => (
            <div key={i}>
              <span className="cal">
                <time dateTime={r.due} title={r.due}>
                  {short ? shortDate(r.due) : r.due}
                </time>
              </span>
              <div className="grow">
                <b>{r.name}</b> {r.due < state.today && <Tag kind="warn">逾期</Tag>}
                <small>{r.unit !== 'CNY' && qty(r.value) + ' ' + r.unit}</small>
              </div>
              <strong className={tone(r.cny)}>{cash(r.cny, 2, true)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="emptySmall">期间没有已知到期款项</p>
      )}
      {!!x.unknown.length && (
        <p className="small muted">
          未计入 {x.unknown.length} 项待核款项{!short ? ' · ' + x.unknown.join('、') : ''}
        </p>
      )}
      {!short && !!x.timeline.length && (
        <details>
          <summary>按日查看余额</summary>
          {x.timeline.map((t) => (
            <div className="pair" key={t.on}>
              <span>{t.on}</span>
              <b>{cash(t.cash)}</b>
            </div>
          ))}
        </details>
      )}
      {short && (
        <div className="footLink">
          <More onClick={() => open({ type: 'plans' })}>查看安排与收支计划</More>
        </div>
      )}
    </Panel>
  )
}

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
  const { state, open, mutate } = useBook()
  const task = useTask()
  return (
    <Dialog large title="安排与收支计划">
      <div className="split">
        <Arrival />
        <Panel
          title={state.scopes[state.current.scope] + '收支计划'}
          action={
            <button
              className="link"
              disabled={state.current.scope === 'family' && !state.members.length}
              onClick={() => open({ type: 'payment' })}
            >
              <Plus size={15} />
              添加计划
            </button>
          }
        >
          {state.plans.length ? (
            <div className="entryList">
              {state.plans.map((p) => (
                <div key={p.id}>
                  <div className="grow">
                    <b>{p.name}</b>
                    <small>
                      {p.due}
                      {state.current.scope === 'family' && ' · ' + state.bookNames[p.book || 'main']}
                    </small>
                  </div>
                  <strong>{cash(+p.amount * (p.income ? 1 : -1), 2, true)}</strong>
                  <button
                    className="link"
                    onClick={() =>
                      task.run(() =>
                        mutate(
                          'plan',
                          { id: p.id, done: !p.done },
                          p.done ? '已重新加入安排' : '已从未来安排移除',
                        ),
                      )
                    }
                  >
                    {p.done ? '重新安排' : '标为完成'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="暂无手动计划" />
          )}
          {task.alert}
        </Panel>
      </div>
    </Dialog>
  )
}
