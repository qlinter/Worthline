import { cash, percentText, hasSubcent, storedPercent } from './amounts'
import { useState } from 'react'
import { SpecialBalance } from './SpecialHeader'
import { FlatAction } from './FlatAction'
import { Plus, Pencil } from 'lucide-react'
import { Actions, Dialog, Field, Note, Select, UnitAmount, useBook, useTask } from './shared'
import type { Line } from './types'
import type { Metrics } from './specials'

const types = { cost: '追加投入', recovered: '回收' }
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
  compact,
  single,
  rev,
}: {
  row: ReturnLine
  section: string
  metrics: Metrics
  compact: boolean
  single: boolean
  rev: number
}) {
  const [editing, edit] = useState<{ entry?: Entry; rev: number }>()
  const { labels, hidden } = metrics
  const visible = (key: string) => !hidden.includes(key)
  const amount = (value: string | null) =>
    row.unit === 'CNY' && !hasSubcent(value) ? cash(value) : <UnitAmount value={value} unit={row.unit} />
  const amounts = ['cost', 'collected', ...(!compact ? ['remaining' as const] : []), 'returnAmount'] as const
  return (
    <div className="returnBox">
      <SpecialBalance
        row={row}
        single={single}
        compact={compact}
        detail={Number(row.equity) > 0 ? '持股 ' + storedPercent(row.equity) : ''}
        label={labels.value}
      >
        {visible('value') ? amount(row.value) : null}
      </SpecialBalance>
      {(!compact || single) && (
        <>
          <div className="returnNumbers specialNumbers">
            {amounts.map((key) => {
              const rate = key === 'collected' ? 'recoveryRate' : key === 'returnAmount' ? 'returnRate' : null
              const showRate = rate && visible(rate)
              if (!visible(key) && !showRate) return null
              const percent =
                showRate && (row[rate] === null ? '待补投入' : percentText(row[rate], rate === 'returnRate'))
              return (
                <div key={key}>
                  {visible(key) && (
                    <>
                      <small>{labels[key]}</small>
                      <strong
                        className={
                          key === 'returnAmount'
                            ? Number(row[key]) < 0
                              ? 'negative'
                              : Number(row[key]) > 0
                                ? 'positive'
                                : ''
                            : ''
                        }
                      >
                        {amount(row[key])}
                      </strong>
                    </>
                  )}
                  {showRate && (
                    <small className="returnRate">
                      {labels[rate]} {percent}
                    </small>
                  )}
                </div>
              )
            })}
          </div>
          <div className="returnAction">
            {!compact && (row.basis || row.note) && <small>{row.basis || row.note}</small>}
            <button
              type="button"
              className="quietAction"
              aria-label={'更新投入与回收 ' + row.name}
              onClick={() => edit({ rev })}
            >
              <Plus aria-hidden size={15} />
              投入 / 回收
            </button>
          </div>
        </>
      )}
      {!compact && !!row.entries.length && (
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
              <FlatAction
                icon={Pencil}
                label={'编辑明细 ' + entry.on + ' ' + types[entry.field]}
                onClick={() => edit({ entry, rev })}
              />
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
  const [form, set] = useState({
    cost: '',
    recovered: '',
    value: '',
    ...(entry ?? { id: '', field: 'recovered' as const, amount: '', on: state.today, note: '' }),
  })
  const [remove, ask] = useState(false)
  async function save() {
    const common = { section, position: row.id, on: form.on, note: form.note, rev }
    if (entry) {
      await mutate(
        'return_entry',
        { ...common, id: entry.id, amount: form.amount, field: form.field, remove },
        remove ? '明细已删除' : '明细已保存',
      )
    } else {
      await mutate(
        'update_returns',
        { ...common, cost: form.cost.trim(), recovered: form.recovered.trim(), value: form.value.trim() },
        '投入与回收已更新',
      )
    }
    close()
  }
  return (
    <Dialog
      title={entry ? '编辑投入与回收' : '更新投入与回收'}
      desc={row.name + ' · ' + row.unit}
      close={close}
    >
      <form className="stack compact" onSubmit={task.submit(save)}>
        {remove ? (
          <Note warn>确认删除这笔明细？累计金额会重新计算。</Note>
        ) : (
          <>
            <div className="formGrid">
              {entry ? (
                <Field label="明细类型">
                  <Select
                    name="明细类型"
                    values={types}
                    value={form.field}
                    onChange={(field) => set({ ...form, field: field as Entry['field'] })}
                  />
                </Field>
              ) : (
                <Field label="当前权益">
                  <input
                    inputMode="decimal"
                    placeholder="留空不改"
                    value={form.value}
                    onChange={(e) => set({ ...form, value: e.target.value })}
                  />
                </Field>
              )}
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
            {entry ? (
              <Field label={'本次金额（' + row.unit + '）'}>
                <input
                  required
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => set({ ...form, amount: e.target.value })}
                />
              </Field>
            ) : (
              <div className="formGrid">
                <Field label="本次投入">
                  <input
                    inputMode="decimal"
                    placeholder="追加投入金额"
                    value={form.cost}
                    onChange={(e) => set({ ...form, cost: e.target.value })}
                  />
                </Field>
                <Field label="本次回收">
                  <input
                    inputMode="decimal"
                    placeholder="本金与分红合计"
                    value={form.recovered}
                    onChange={(e) => set({ ...form, recovered: e.target.value })}
                  />
                </Field>
              </div>
            )}
            <Field label="备注">
              <input
                value={form.note}
                maxLength={200}
                onChange={(e) => set({ ...form, note: e.target.value })}
              />
            </Field>
            <small>
              {entry ? '更正这笔明细不会重算账户估值。' : '投入与回收只填新增金额，现金账户需单独核对。'}
            </small>
          </>
        )}
        {task.alert}
        <Actions
          label={remove ? '确认删除' : entry ? '保存明细' : '保存更新'}
          disabled={
            task.pending || (!entry && ![form.cost, form.recovered, form.value].some((x) => x.trim()))
          }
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
