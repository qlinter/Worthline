import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Actions, Dialog, Field, Note, Tag, useBook, useTask } from './shared'
import type { Book } from './types'

export function BookManager() {
  const { state, scope, mutate } = useBook()
  const { books, owners, bookNames, members } = state
  const task = useTask()
  const [edit, set] = useState<{ id: string; name: string; included: boolean; rev: number }>()
  const [confirm, ask] = useState(false)
  const current = books.find((row) => row.id === edit?.id)
  const combined = current?.id === 'family'
  const removed = books.filter((b) => b.removed)
  function start(row?: Book) {
    task.fail('')
    ask(false)
    set({ id: row?.id || '', name: row?.name || '', included: row?.included ?? true, rev: state.rev })
  }
  function close() {
    set(undefined)
    task.fail('')
  }
  async function save() {
    if (!edit) return
    await mutate('book', { ...edit, remove: confirm }, confirm ? '账本已删除，历史月报已保留' : '账本已保存')
    close()
  }
  const blocked =
    current &&
    (Object.keys(owners).length === 1
      ? '请至少保留一个账本。'
      : current.accounts
        ? '请先移走或关闭该账本中的账户。'
        : current.allocated
          ? '请先解除账户的划拨比例。'
          : current.entries
            ? '请先调整重大资产变动的归属。'
            : current.plans
              ? '请先处理未完成的收支计划。'
              : '')
  function row(b: Book) {
    const derived = b.id === 'family'
    return (
      <div key={b.id} className="pair bookRow">
        <div className="grow">
          <div className="row wrap">
            <b>{b.name}</b>
            {scope === b.id && <Tag kind="ok">当前</Tag>}
          </div>
          <small>
            {derived
              ? members.map((k) => bookNames[k]).join('、') || '暂无参与合并的账本'
              : b.accounts + ' 个账户 · ' + (b.included ? '参与合并' : '不参与合并')}
          </small>
        </div>
        {b.removed ? (
          <button
            type="button"
            className="link"
            disabled={task.pending}
            onClick={() =>
              task.run(() => mutate('book', { id: b.id, restore: true }, '账本已恢复').then(() => {}))
            }
          >
            恢复
          </button>
        ) : (
          <button type="button" className="link" aria-label={'编辑账本 ' + b.name} onClick={() => start(b)}>
            编辑
          </button>
        )}
      </div>
    )
  }
  return (
    <Dialog title={edit ? (edit.id ? '编辑账本' : '新增账本') : '管理账本'} close={edit ? close : undefined}>
      {edit ? (
        <form className="stack compact" onSubmit={task.submit(save)}>
          <Field label="账本名称">
            <input
              autoFocus
              required={!confirm}
              disabled={confirm || task.pending}
              maxLength={24}
              value={edit.name}
              onChange={(e) => set({ ...edit, name: e.target.value })}
            />
          </Field>
          {combined ? (
            <small>在各账本中勾选「参与合并」即可调整合并范围。</small>
          ) : (
            <label className="check">
              <input
                type="checkbox"
                disabled={confirm || task.pending}
                checked={edit.included}
                onChange={(e) => set({ ...edit, included: e.target.checked })}
              />
              参与合并
            </label>
          )}
          {confirm && <Note warn>{blocked || '删除后保留历史月报，可以在已删除账本中恢复。'}</Note>}
          {task.alert}
          <Actions
            label={confirm ? '确认删除' : '保存账本'}
            disabled={task.pending || (!confirm && !edit.name.trim()) || !!(confirm && blocked)}
            cancel={confirm ? () => ask(false) : close}
          >
            {current && !combined && !confirm && (
              <button className="link dangerText" type="button" onClick={() => ask(true)}>
                删除账本
              </button>
            )}
            <span className="grow" />
          </Actions>
        </form>
      ) : (
        <div className="stack compact">
          <div>{books.filter((b) => !b.removed && b.id !== 'family').map(row)}</div>
          <div className="stageBox">{books.filter((b) => b.id === 'family').map(row)}</div>
          {!!removed.length && (
            <details>
              <summary>已删除账本 · {removed.length}</summary>
              {removed.map(row)}
            </details>
          )}
          {task.alert}
          <button className="btn primary" onClick={() => start()}>
            <Plus />
            新增账本
          </button>
        </div>
      )}
    </Dialog>
  )
}
