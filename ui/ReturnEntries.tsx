import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Actions, Dialog, Field, Note, Select, UnitAmount, fmt, useBook, useTask } from './shared'
import type { Line } from './types'
import type { Metrics } from './SpecialEditor'

const types = { cost: '追加投入', capitalBack: '收回本金', dividends: '收到分红' }
type Entry = { id: string; field: keyof typeof types; on: string; amount: string; note: string }
export type ReturnLine = Line & {
  remaining: string
  collected: string
  returnAmount: string | null
  returnRate: string | null
  recoveryRate: string | null
  entries: Entry[]
}

export function ReturnEntries({
  row,
  section,
  metrics,
  rev,
}: {
  row: ReturnLine
  section: string
  metrics: Metrics
  rev: number
}) {
  const { state, open } = useBook()
  const [editing, edit] = useState<{ entry?: Entry; rev: number }>()
  const { labels, hidden } = metrics
  const numberFields: Record<string, string | null> = {
    cost: row.cost,
    capitalBack: row.capitalBack || '0',
    dividends: row.dividends || '0',
    collected: row.collected,
    remaining: row.remaining,
    value: row.value,
    returnAmount: row.returnAmount,
  }
  const rates: Record<string, string | null> = { returnRate: row.returnRate, recoveryRate: row.recoveryRate }
  return (
    <div className="stageBox returnBox">
      <div className="row wrap spaced">
        <button
          type="button"
          className="textBtn"
          onClick={() => open({ type: 'detail', id: row.id, holding: row })}
        >
          <b>{row.name}</b>
        </button>
        <div className="row wrap">
          <button className="link" onClick={() => open({ type: 'position', id: row.id, line: row })}>
            更新经营回报
          </button>
          <button
            className="btn smallBtn"
            aria-label={'登记投入与回收 ' + row.name}
            onClick={() => edit({ rev })}
          >
            <Plus />
            登记明细
          </button>
        </div>
      </div>
      <small>
        {state.bookNames[row.book]} · {row.categoryLabel || row.category} · {row.unit}
        {Number(row.equity) > 0 ? ' · 持股 ' + row.equity + '%' : ''}
        {row.dividendOn && <span className="lastDividend"> · 最近分红 {row.dividendOn}</span>}
      </small>
      <div className="insightStats">
        {Object.entries(numberFields).map(([k, value]) =>
          hidden.includes(k) ? null : (
            <div key={k}>
              <small>{labels[k]}</small>
              <strong>
                <UnitAmount value={value} unit={row.unit} />
              </strong>
            </div>
          ),
        )}
        {Object.entries(rates).map(([k, value]) =>
          hidden.includes(k) ? null : (
            <div key={k}>
              <small>{labels[k]}</small>
              <strong>{value === null ? '待补投入' : fmt(value, 2, k === 'returnRate') + '%'}</strong>
            </div>
          ),
        )}
      </div>
      {(row.basis || row.note) && <small>估值依据 · {row.basis || row.note}</small>}
      {!!row.entries.length && (
        <details className="returnHistory">
          <summary>投入与回收明细 · {row.entries.length} 笔</summary>
          {row.entries.map((entry) => (
            <div className="pair" key={entry.id}>
              <span className="grow">
                {types[entry.field]}
                <small>
                  {entry.on}
                  {entry.note ? ' · ' + entry.note : ''}
                </small>
              </span>
              <b>
                <UnitAmount value={entry.amount} unit={row.unit} />
              </b>
              <button
                className="link"
                aria-label={'编辑明细 ' + entry.on + ' ' + types[entry.field]}
                onClick={() => edit({ entry, rev })}
              >
                编辑
              </button>
            </div>
          ))}
        </details>
      )}
      {editing && <ReturnEditor {...editing} section={section} row={row} close={() => edit(undefined)} />}
    </div>
  )
}

function ReturnEditor({
  entry,
  rev,
  row,
  section,
  close,
}: {
  entry?: Entry
  rev: number
  row: ReturnLine
  section: string
  close: () => void
}) {
  const { mutate, state } = useBook()
  const task = useTask()
  const [form, set] = useState<Entry>(
    entry ?? { id: '', field: 'capitalBack', amount: '', on: state.today, note: '' },
  )
  const [remove, ask] = useState(false)
  async function save() {
    await mutate(
      'return_entry',
      { ...form, section, position: row.id, remove, rev },
      remove ? '明细已删除' : '明细已保存，账户余额不变',
    )
    close()
  }
  return (
    <Dialog
      title={entry ? '编辑投入与回收' : '登记投入与回收'}
      desc={row.name + ' · ' + row.unit}
      close={close}
    >
      <form className="stack compact" onSubmit={task.submit(save)}>
        {remove ? (
          <Note warn>确认删除这笔明细？累计金额会重新计算。</Note>
        ) : (
          <>
            <div className="formGrid">
              <Field label="明细类型">
                <Select
                  name="明细类型"
                  values={types}
                  value={form.field}
                  onChange={(field) => set({ ...form, field: field as Entry['field'] })}
                />
              </Field>
              <Field label="发生日期">
                <input
                  type="date"
                  value={form.on}
                  min="1900-01-01"
                  max={state.today}
                  required
                  onChange={(e) => set({ ...form, on: e.target.value })}
                />
              </Field>
            </div>
            <Field label={'本次金额（' + row.unit + '）'}>
              <input
                required
                inputMode="decimal"
                value={form.amount}
                onChange={(e) => set({ ...form, amount: e.target.value })}
              />
            </Field>
            <Field label="备注">
              <input
                value={form.note}
                maxLength={200}
                onChange={(e) => set({ ...form, note: e.target.value })}
              />
            </Field>
            <small>只填尚未计入累计数的金额。登记后账户余额不变。</small>
          </>
        )}
        {task.alert}
        <Actions
          label={remove ? '确认删除' : '保存明细'}
          disabled={task.pending}
          cancel={remove ? () => ask(false) : close}
        >
          {entry && !remove && (
            <button type="button" className="link dangerText" onClick={() => ask(true)}>
              删除明细
            </button>
          )}
          <span className="grow" />
        </Actions>
      </form>
    </Dialog>
  )
}
