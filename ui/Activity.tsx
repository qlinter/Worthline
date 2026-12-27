import { countLabel, tx } from './i18n'
import { systemChoices } from './displayLabels'
import { cash } from './amounts'
import { FlatAction } from './FlatAction'
import { useState } from 'react'
import { Module, PageLayout } from './PageLayout'
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, Sigma, Pencil, Ban } from 'lucide-react'
import { useResource } from './useResource'
import { defaultOwner } from './accountFields'
import {
  Actions,
  Dialog,
  Empty,
  Field,
  Loading,
  usePagination,
  Panel,
  Select,
  Tabs,
  Tag,
  tone,
  useBook,
  useTask,
} from './shared'
import type { Change, ChangeSummary, Direction } from './types'

export function EventEdit({ entry, seed }: { entry?: Change; seed?: Omit<Change, 'id'> }) {
  const { state, open, mutate } = useBook()
  const task = useTask()
  const [form, set] = useState({
    on: entry?.on || state.today,
    book: entry?.book || defaultOwner(state),
    type: entry?.type || '收入',
    direction: entry?.direction || state.changeTypes['收入'],
    amount: entry?.amount || '',
    note: entry?.note || '',
    ...seed,
  })
  return (
    <Dialog
      title={entry ? tx('编辑重大资产变动') : tx('记录重大资产变动')}
      desc={tx('独立记录，不改变账户余额。')}
    >
      <form
        onSubmit={task.submit(async () => {
          await mutate(
            entry ? 'event_update' : 'event',
            entry ? { ...form, id: entry.id, action: 'edit' } : form,
            tx('已保存到「{0}」的重大资产变动，账户余额不变', state.bookNames[form.book]),
          )
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label={tx('变动日期')}>
            <input
              type="date"
              required
              max={state.today}
              value={form.on}
              onChange={(e) => set({ ...form, on: e.target.value })}
            />
          </Field>
          <Field label={tx('归属账本')}>
            <Select
              values={state.owners}
              value={form.book}
              onChange={(book) => set({ ...form, book: book as Change['book'] })}
            />
          </Field>
          <Field label={tx('变动类型')}>
            <Select
              values={systemChoices(Object.keys(state.changeTypes))}
              value={form.type}
              onChange={(type) => set({ ...form, type, direction: state.changeTypes[type] })}
            />
          </Field>
          <Field label={tx('统计方向')}>
            <Select
              values={systemChoices(['增加', '减少', '内部调整'])}
              value={form.direction}
              onChange={(direction) => set({ ...form, direction: direction as Direction })}
            />
          </Field>
          <Field label={tx('变动金额（人民币）')} wide>
            <input
              required
              autoFocus
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set({ ...form, amount: e.target.value })}
              placeholder={tx('如 10000')}
            />
          </Field>
          <Field label={tx('变动说明（选填）')} wide>
            <input
              maxLength={500}
              value={form.note}
              onChange={(e) => set({ ...form, note: e.target.value })}
              placeholder={tx('如 年终奖到账、购车、提前还贷')}
            />
          </Field>
        </div>
        {task.alert}
        <Actions label={tx('保存变动')} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

function VoidChange({ entry, close }: { entry: Change; close: () => void }) {
  const { mutate, state } = useBook()
  const task = useTask()
  const [reason, set] = useState('')
  return (
    <Dialog title={tx('作废重大资产变动')} desc={tx('作废后保留记录，不参与统计。')} close={close}>
      <form
        onSubmit={task.submit(async () => {
          await mutate('event_update', { id: entry.id, action: 'void', reason }, tx('已作废变动'))
          close()
        })}
      >
        <p>
          {entry.on} · {state.bookNames[entry.book]} · {tx(entry.type)} · {cash(entry.amount)}
        </p>
        <Field label={tx('作废原因')}>
          <input required autoFocus maxLength={300} value={reason} onChange={(e) => set(e.target.value)} />
        </Field>
        {task.alert}
        <Actions label={tx('确认作废')} cancel={close} disabled={task.pending} />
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
  return (
    <div className="metricRow" data-length={digits > 11 ? 'extra' : digits > 8 ? 'long' : 'normal'}>
      {metrics.map(([name, value, Icon, color]) => (
        <div className="metric" key={tx(name)}>
          <div className="metricLabel">
            <Icon size={16} aria-hidden />
            {tx(name)}
          </div>
          <b className={color}>{cash(value, name === '增减差额')}</b>
        </div>
      ))}
    </div>
  )
}

function ChangeGroups({ data }: { data: ChangeSummary }) {
  const highest = Number(data.groups[0]?.amount)
  return (
    <Panel title={tx('按类型汇总')} action={<small>{tx('人民币')}</small>}>
      <div className="changeGroups">
        {data.groups.map((g) => (
          <div key={g.type + g.direction}>
            <div className="pair">
              <span>
                <b>{tx(g.type)}</b> · {tx(g.direction)} · {g.count} {countLabel(g.count, '笔')}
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
  )
}

function ChangeList({ data }: { data: ChangeSummary }) {
  const { open, state } = useBook()

  const [tab, setTab] = useState('active')
  const [voiding, setVoiding] = useState<Change>()
  const rows = data.rows.filter((row) => !!row.void === (tab === 'void'))
  const { items, controls, setPage } = usePagination(rows)
  return (
    <Panel
      title={tx('变动明细 · {0}', rows.length)}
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
                <th className="date">{tx('日期')}</th>
                <th>{tx('归属账本')}</th>
                <th>{tx('类型 / 方向')}</th>
                <th className="num">{tx('金额（人民币）')}</th>
                <th>{tx('说明')}</th>
                <th className="num">{tx('操作')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td className="date">
                    <time>{row.on}</time>
                  </td>
                  <td>{state.bookNames[row.book]}</td>
                  <td>
                    <Tag>{tx(row.type)}</Tag> {tx(row.direction)}
                  </td>
                  <td className="num">
                    <b>{cash(row.amount)}</b>
                  </td>
                  <td>
                    {row.note || '—'}
                    {row.void && (
                      <small>
                        {tx('作废原因 ·')} {row.reason}
                      </small>
                    )}
                  </td>
                  <td className="num">
                    {row.void ? (
                      <Tag>{tx('已作废')}</Tag>
                    ) : (
                      <div className="row">
                        <FlatAction
                          icon={Pencil}
                          label={tx('编辑')}
                          title={tx('编辑变动')}
                          onClick={() => open({ type: 'event', entry: row })}
                        />
                        <FlatAction
                          icon={Ban}
                          label={tx('作废')}
                          title={tx('作废变动')}
                          onClick={() => setVoiding(row)}
                        />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={tab === 'void' ? tx('这段时间没有作废记录') : tx('这段时间没有重大资产变动')} />
      )}
      {controls}
      {voiding && <VoidChange entry={voiding} close={() => setVoiding(undefined)} />}
    </Panel>
  )
}

export function ActivityPage() {
  const { state, scope } = useBook()
  const [range, setRange] = useState('all')

  const start =
    range === 'month'
      ? state.today.slice(0, 8) + '01'
      : range === 'year'
        ? state.today.slice(0, 4) + '-01-01'
        : ''
  const query = new URLSearchParams({ scope, start, end: state.today }).toString()
  const result = useResource<ChangeSummary>('changes?' + query, state.rev)
  return (
    <div className="stack">
      <div className="changeIntro">
        <small>{tx('独立统计 · 不影响账户余额')}</small>
        <Tabs items={{ all: '全部', year: '本年', month: '本月' }} value={range} onChange={setRange} />
      </div>
      {!result.data && !result.error ? (
        <Loading />
      ) : result.data ? (
        <PageLayout page="activity">
          <Module id="summary" label={tx('变动概览')}>
            <Summary data={result.data} />
          </Module>
          {!!result.data.groups.length && (
            <Module id="groups" label={tx('按类型汇总')}>
              <ChangeGroups data={result.data} />
            </Module>
          )}
          <Module id="entries" label={tx('变动明细')}>
            <ChangeList data={result.data} key={query} />
          </Module>
        </PageLayout>
      ) : (
        <div role="alert" className="error">
          {result.error}
        </div>
      )}
    </div>
  )
}
