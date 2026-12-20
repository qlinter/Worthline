import { useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, Sigma } from 'lucide-react'
import { api, errorText } from './api'
import {
  Actions,
  Dialog,
  Empty,
  Field,
  Loading,
  Pages,
  Panel,
  Select,
  Tabs,
  Tag,
  cash,
  scopes,
  tone,
  useBook,
  useTask,
} from './shared'
import type { Change, ChangeSummary, Direction } from './types'

export function EventEdit({ entry }: { entry?: Change }) {
  const { state, scope, open, mutate } = useBook()
  const task = useTask()
  const [form, set] = useState({
    on: entry?.on || state.today,
    book: entry?.book || (scope === 'edu' ? 'edu' : 'main'),
    type: entry?.type || '收入',
    direction: entry?.direction || state.changeTypes['收入'],
    amount: entry?.amount || '',
    note: entry?.note || '',
  })
  return (
    <Dialog
      title={entry ? '编辑重大资产变动' : '记录重大资产变动'}
      desc="仅供独立分析，不会改变任何账户余额、负债或财务总览。"
    >
      <form
        onSubmit={task.submit(async () => {
          await mutate(
            entry ? 'event_update' : 'event',
            entry ? { ...form, id: entry.id, action: 'edit' } : form,
            '已保存到「' + scopes[form.book] + '」的重大资产变动，账户余额不变',
          )
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label="变动日期">
            <input
              type="date"
              required
              max={state.today}
              value={form.on}
              onChange={(e) => set({ ...form, on: e.target.value })}
            />
          </Field>
          <Field label="归属账本">
            <Select
              values={{ main: scopes.main, edu: scopes.edu }}
              value={form.book}
              onChange={(book) => set({ ...form, book: book as Change['book'] })}
            />
          </Field>
          <Field label="变动类型">
            <Select
              values={Object.keys(state.changeTypes)}
              value={form.type}
              onChange={(type) => set({ ...form, type, direction: state.changeTypes[type] })}
            />
          </Field>
          <Field label="统计方向">
            <Select
              values={['增加', '减少', '内部调整']}
              value={form.direction}
              onChange={(direction) => set({ ...form, direction: direction as Direction })}
            />
          </Field>
          <Field label="变动金额（人民币）" wide hint="填写正数。内部调整单列，不计入增减差额。">
            <input
              required
              autoFocus
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set({ ...form, amount: e.target.value })}
              placeholder="如 10000"
            />
          </Field>
          <Field label="变动说明（选填）" wide>
            <input
              maxLength={500}
              value={form.note}
              onChange={(e) => set({ ...form, note: e.target.value })}
              placeholder="如 年终奖到账、购车、提前还贷"
            />
          </Field>
        </div>
        {task.alert}
        <Actions label="保存变动" disabled={task.pending} />
      </form>
    </Dialog>
  )
}

function VoidChange({ entry, close }: { entry: Change; close: () => void }) {
  const { mutate } = useBook()
  const task = useTask()
  const [reason, set] = useState('')
  return (
    <Dialog title="作废重大资产变动" desc="作废后保留原记录，从分析中移除。账户余额不变。" close={close}>
      <form
        onSubmit={task.submit(async () => {
          await mutate('event_update', { id: entry.id, action: 'void', reason }, '已作废变动')
          close()
        })}
      >
        <p>
          {entry.on} · {scopes[entry.book]} · {entry.type} · {cash(entry.amount)}
        </p>
        <Field label="作废原因">
          <input required autoFocus maxLength={300} value={reason} onChange={(e) => set(e.target.value)} />
        </Field>
        {task.alert}
        <Actions label="确认作废" cancel={close} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

function Summary({ data }: { data: ChangeSummary }) {
  const metrics = [
    ['记录增加', data.increase, ArrowUpRight, 'positive'],
    ['记录减少', data.decrease, ArrowDownRight, 'negative'],
    ['增减差额', data.net, Sigma, tone(data.net)],
    ['内部调整', data.internal, ArrowLeftRight, ''],
  ] as const
  const digits = Math.max(...metrics.map(([, value]) => value.split('.')[0].length))
  const highest = Number(data.groups[0]?.amount)
  return (
    <>
      <div className="metricRow" data-length={digits > 11 ? 'extra' : digits > 8 ? 'long' : 'normal'}>
        {metrics.map(([name, value, Icon, color]) => (
          <div className="metric" key={name}>
            <div className="metricLabel">
              <Icon size={16} aria-hidden />
              {name}
            </div>
            <b className={color}>{cash(value, 2, name === '增减差额')}</b>
          </div>
        ))}
      </div>
      {!!data.groups.length && (
        <Panel title="按类型汇总" action={<small>人民币 · 已排除作废记录</small>}>
          <div className="changeGroups">
            {data.groups.map((g) => (
              <div key={g.type + g.direction}>
                <div className="pair">
                  <span>
                    <b>{g.type}</b> · {g.direction} · {g.count} 笔
                  </span>
                  <strong>{cash(g.amount)}</strong>
                </div>
                <span className="meter">
                  <i
                    className={g.direction === '减少' ? 'down' : g.direction === '内部调整' ? 'internal' : ''}
                    style={{ width: (Number(g.amount) / highest) * 100 + '%' }}
                  />
                </span>
              </div>
            ))}
          </div>
        </Panel>
      )}
    </>
  )
}

function ChangeList({ data }: { data: ChangeSummary }) {
  const { open } = useBook()
  const [page, setPage] = useState(0)
  const [tab, setTab] = useState('active')
  const [voiding, setVoiding] = useState<Change>()
  const rows = data.rows.filter((row) => !!row.void === (tab === 'void'))
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / 15) - 1))
  return (
    <Panel
      title={'变动明细 · ' + rows.length}
      action={
        <Tabs
          items={{ active: '有效', void: '已作废' }}
          value={tab}
          onChange={(t) => {
            setPage(0)
            setTab(t)
          }}
        />
      }
    >
      {rows.length ? (
        <div className="tableScroll activityTable">
          <table>
            <thead>
              <tr>
                <th className="date">日期</th>
                <th>归属账本</th>
                <th>类型 / 方向</th>
                <th className="num">金额（人民币）</th>
                <th>说明</th>
                <th className="num">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(index * 15, index * 15 + 15).map((row) => (
                <tr key={row.id}>
                  <td className="date">
                    <time>{row.on}</time>
                  </td>
                  <td>{scopes[row.book]}</td>
                  <td>
                    <Tag>{row.type}</Tag> {row.direction}
                  </td>
                  <td className="num">
                    <b>{cash(row.amount)}</b>
                  </td>
                  <td>
                    {row.note || '—'}
                    {row.void && <small>作废原因 · {row.reason}</small>}
                  </td>
                  <td className="num">
                    {row.void ? (
                      <Tag>已作废</Tag>
                    ) : (
                      <div className="row">
                        <button className="link" onClick={() => open({ type: 'event', entry: row })}>
                          编辑
                        </button>
                        <button className="link dim" onClick={() => setVoiding(row)}>
                          作废
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={tab === 'void' ? '这段时间没有作废记录' : '这段时间没有重大资产变动'}
          desc={tab === 'active' && '可按需记录大额收入、支出和投资调整。日常只需在「账户与资产」更新余额。'}
        />
      )}
      <Pages n={rows.length} index={index} change={setPage} />
      {voiding && <VoidChange entry={voiding} close={() => setVoiding(undefined)} />}
    </Panel>
  )
}

export function ActivityPage() {
  const { state, scope } = useBook()
  const [range, setRange] = useState('all')
  const [result, setResult] = useState<{ key: string; data?: ChangeSummary; error?: string }>()
  const start =
    range === 'month'
      ? state.today.slice(0, 8) + '01'
      : range === 'year'
        ? state.today.slice(0, 4) + '-01-01'
        : ''
  const query = new URLSearchParams({ scope, start, end: state.today }).toString()
  const key = query + ':' + state.rev
  useEffect(() => {
    let active = true
    api<ChangeSummary>('changes?' + query)
      .then((data) => {
        if (active) setResult({ key, data })
      })
      .catch((e) => {
        if (active) setResult({ key, error: errorText(e) })
      })
    return () => {
      active = false
    }
  }, [key, query])
  return (
    <div className="stack">
      <div className="changeIntro">
        <div>
          <b>仅供复盘，不影响账户余额和财务总览。</b>
          <p className="small muted">按填写的归属账本统计。差额仅含已记录的增加与减少，内部调整单列。</p>
        </div>
        <Tabs items={{ all: '全部', year: '本年', month: '本月' }} value={range} onChange={setRange} />
      </div>
      {result?.key !== key ? (
        <Loading />
      ) : result.data ? (
        <>
          <Summary data={result.data} />
          <ChangeList data={result.data} key={query} />
        </>
      ) : (
        <div role="alert" className="error">
          {result.error}
        </div>
      )}
    </div>
  )
}
