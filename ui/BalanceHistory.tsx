import { notice, tx } from './i18n'
import { useState } from 'react'
import { Edit3, Trash2 } from 'lucide-react'
import { Dialog, Field, Note, Tag, time, useBook, useTask, balance } from './shared'
import type { Position } from './types'

type Check = {
  id: string
  on: string
  value: string
  mode: string
  recorded: string
  edited?: string
  source: string
  note: string
}
export type BalanceRecords = { rev: number; history: Check[] }
type Selection = { records: BalanceRecords; row: Check; remove: boolean; account: Position }

export function BalanceHistory({ account, records }: { account: Position; records: BalanceRecords }) {
  const { state } = useBook()
  const [selection, select] = useState<Selection>()
  const only = records.history.filter((o) => o.mode !== '关闭').length <= 1
  return (
    <>
      <div className="entryList balanceHistory">
        {records.history.map((o, i) => {
          const amount = balance(state, o.value, account.unit) + ' ' + account.unit
          const label = o.on + ' · ' + amount
          return (
            <div key={o.id} className="balanceCheck">
              <div className="checkInfo">
                <div className="row wrap">
                  <b>{o.on}</b>
                  {!i && !account.closed && <Tag kind="ok">{tx('最新')}</Tag>}
                  {o.edited && <small title={time(o.edited)}>{tx('已修改')}</small>}
                </div>
                <small>{[tx(o.mode), notice(o.source), o.note].filter(Boolean).join(' · ')}</small>
              </div>
              <strong>{amount}</strong>
              {o.mode === '关闭' ? (
                <small>{tx('系统记录')}</small>
              ) : (
                <div className="row">
                  <button
                    className="icon"
                    aria-label={tx('修改核对记录 {0}', label)}
                    title={tx('修改核对记录')}
                    onClick={() => select({ records, row: o, remove: false, account })}
                  >
                    <Edit3 size={16} />
                  </button>
                  <button
                    className="icon dangerText"
                    aria-label={tx('删除核对记录 {0}', label)}
                    title={only ? tx('至少保留一条核对记录') : tx('删除核对记录')}
                    disabled={only}
                    onClick={() => select({ records, row: o, remove: true, account })}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {only && <small>{tx('至少保留一条核对记录，余额有误可直接修改。')}</small>}
      {selection && <Correction {...selection} close={() => select(undefined)} />}
    </>
  )
}

function Correction({ account, records, row, remove, close }: Selection & { close: () => void }) {
  const { state, mutate } = useBook()
  const task = useTask()
  const [on, date] = useState(row.on)
  const [value, amount] = useState(row.value)
  const [note, annotate] = useState(row.note)
  const stale = records.rev !== state.rev
  const others = records.history.filter((o) => o.id !== row.id && o.mode !== '关闭')
  const conflict = !remove && on !== row.on && others.some((o) => o.on === on)
  const newest = records.history[0].id === row.id
  const next = others[0]
  const earliest = others.at(-1)
  const first = remove ? earliest?.on : earliest && earliest.on < on ? earliest.on : on
  const noteOnly = !remove && on === row.on && value.trim() === row.value && note.trim() !== row.note
  const changed = on !== row.on || value.trim() !== row.value || note.trim() !== row.note
  const payload = { id: account.id, observation: row.id, rev: records.rev }
  return (
    <Dialog
      title={remove ? tx('删除核对记录') : tx('修改核对记录')}
      desc={tx('{0} · 账户全额', account.name)}
      close={close}
    >
      <form
        className="stack compact"
        onChange={() => task.fail('')}
        onSubmit={task.submit(async () => {
          if (stale || conflict) return
          if (remove) await mutate('delete_balance', { ...payload, confirm: true }, tx('已删除核对记录'))
          else await mutate('correct_balance', { ...payload, on, value, note }, tx('已修改核对记录'))
          close()
        })}
      >
        <div className="checkSummary">
          <div className="pair">
            <b>{row.on}</b>
            <strong>
              {balance(state, row.value, account.unit)} {account.unit}
            </strong>
          </div>
          <small>
            {[tx(row.mode), tx('{0} 录入', time(row.recorded)), notice(row.source), remove && row.note]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
        {!remove && (
          <>
            <Field label={tx('核对日期')}>
              <input
                type="date"
                required
                value={on}
                min="1900-01-01"
                max={account.closed || state.today}
                onChange={(e) => date(e.target.value)}
              />
            </Field>
            <Field label={tx('余额或数量（{0}）', account.unit)}>
              <input required inputMode="decimal" value={value} onChange={(e) => amount(e.target.value)} />
            </Field>
            <Field label={tx('备注')}>
              <input maxLength={500} value={note} onChange={(e) => annotate(e.target.value)} />
            </Field>
          </>
        )}
        {stale ? (
          <Note warn>{tx('账本已有更新。请返回账户详情，重新选择记录。')}</Note>
        ) : conflict ? (
          <Note warn>{tx('该日已有记录，请直接修改当天的记录。')}</Note>
        ) : noteOnly ? (
          <Note>{tx('只修改这条记录的备注，余额、历史估算和已确认月报不变。')}</Note>
        ) : (
          <Note warn={remove}>
            {remove && tx('删除后无法直接撤销。')}
            {!account.closed &&
              (newest && next && (remove || on < next.on)
                ? tx(
                    '当前余额将改用 {0} 的 {1} {2} 作为核对依据。',
                    next.on,
                    balance(state, next.value, account.unit),
                    account.unit,
                  )
                : !remove && (newest || on > records.history[0].on)
                  ? tx('这条记录将作为当前余额的核对依据。')
                  : tx('当前余额不变。'))}
            {first && first !== account.start && tx('账户将从 {0} 起参与估值。', first)}
            {tx('历史估算会重新计算，已确认月报和凭证不变。')}
            {remove && !state.demo && tx('删除前会自动备份。')}
          </Note>
        )}
        {task.alert}
        <div className="actions">
          <button type="button" className="btn" disabled={task.pending} onClick={close}>
            {tx('取消')}
          </button>
          <button
            className={remove ? 'btn danger' : 'btn primary'}
            type="submit"
            disabled={task.pending || stale || conflict || (!remove && (!value.trim() || !changed))}
          >
            {remove ? tx('确认删除') : tx('保存修改')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
