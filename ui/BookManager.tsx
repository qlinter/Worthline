import { useState } from 'react'
import { BookOpen, ChevronRight, Layers3, Pencil, Plus } from 'lucide-react'
import { Actions, Dialog, Field, Note, Tag, useBook, useTask } from './shared'
import type { Book } from './types'

type CreateBook = { added: (id: string) => void; cancel: () => void }

export function BookManager({ create }: { create?: CreateBook }) {
  const { state, scope, mutate, go, busy } = useBook()
  const { books, owners, members, positions } = state
  const family = books.find((b) => b.id === 'family')!
  const included = books.filter((b) => b.included)
  const separate = books.filter((b) => b.id !== 'family' && !b.included)
  const accountCount = included.reduce((sum, b) => sum + b.accounts, 0)
  const task = useTask()
  const [edit, set] = useState<{ id: string; name: string; included: boolean; rev: number } | undefined>(
    create ? { id: '', name: '', included: true, rev: state.rev } : undefined,
  )
  const [confirm, ask] = useState(false)
  const [education, enableEducation] = useState(false)
  const current = books.find((row) => row.id === edit?.id)
  const combined = current?.id === 'family'
  function start(row?: Book) {
    task.fail('')
    ask(false)
    enableEducation(false)
    set({ id: row?.id || '', name: row?.name || '', included: row?.included ?? true, rev: state.rev })
  }
  function close() {
    if (create) return create.cancel()
    set(undefined)
    task.fail('')
  }
  async function save() {
    if (!edit) return
    const result = await mutate(
      'book',
      { ...edit, remove: confirm, education },
      confirm ? '账本已删除，历史月报已保留' : '账本已保存',
    )
    if (create && result.id) create.added(result.id)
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
  function actions(b: Book) {
    return (
      <div className="bookActions">
        <button
          type="button"
          className="link"
          disabled={busy}
          aria-label={'查看' + b.name + '的账户'}
          onClick={() => go('accounts', b.id)}
        >
          查看账户
        </button>
        <button
          type="button"
          className="icon"
          disabled={busy}
          title="编辑账本"
          aria-label={'编辑账本 ' + b.name}
          onClick={() => start(b)}
        >
          <Pencil size={15} />
        </button>
      </div>
    )
  }
  function row(b: Book) {
    const accounts = positions.filter((p) => p.book === b.id && !p.closed)
    return (
      <div key={b.id} className="bookRow">
        <span className="bookMark">
          <BookOpen size={18} />
        </span>
        <div className="bookIdentity">
          <div>
            <b>{b.name}</b>
            {scope === b.id && <Tag kind="ok">当前</Tag>}
          </div>
          {accounts.length ? (
            <details>
              <summary aria-label={'查看' + b.name + '的直属账户'}>
                <ChevronRight size={14} />
                {b.accounts} 个账户
              </summary>
              <ul>
                {accounts.map((p) => (
                  <li key={p.id}>
                    {p.name}
                    <small>{[p.institution, p.unit].filter(Boolean).join(' · ')}</small>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <small>暂无直属账户</small>
          )}
          {!!b.allocated && <small>另有 {b.allocated} 个账户划入份额，合并时按原账本计入</small>}
        </div>
        {actions(b)}
        <button
          className="bookSwitch"
          role="switch"
          type="button"
          disabled={busy || task.pending}
          aria-label={b.name + '参与合并'}
          aria-checked={b.included}
          title={b.included ? '移出合并范围' : '纳入合并范围'}
          onClick={() =>
            task.run(async () => {
              await mutate(
                'book',
                { id: b.id, included: !b.included, rev: state.rev },
                b.name + (b.included ? '已移出合并范围' : '已纳入合并范围'),
              )
            })
          }
        >
          <span aria-hidden />
          {b.included ? '已合并' : '未合并'}
        </button>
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
          {!combined && (
            <div className="bookChoice">
              <label className="check">
                <input
                  type="checkbox"
                  disabled={confirm || task.pending}
                  checked={edit.included}
                  onChange={(e) => set({ ...edit, included: e.target.checked })}
                />
                参与合并
              </label>
              <small>
                {edit.included ? '此账本的直属账户会计入' : '此账本单独统计，账户不计入'}「{family.name}」。
              </small>
            </div>
          )}
          {!edit.id && state.canAddEducation && (
            <div className="bookChoice">
              <label className="check">
                <input
                  type="checkbox"
                  checked={education}
                  disabled={task.pending}
                  onChange={(e) => {
                    enableEducation(e.target.checked)
                    if (e.target.checked && !edit.name.trim()) set({ ...edit, name: '教育基金' })
                  }}
                />
                启用教育基金划拨
              </label>
              <small>可按比例划入其他账户的资产。仅适用于一个账本，创建后不能切换类型。</small>
            </div>
          )}
          {confirm && <Note warn>{blocked || '删除后无法撤销，已确认的月报会保留。'}</Note>}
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
        <div className="bookList">
          <section aria-label="合并范围">
            <div className="bookRoot">
              <span className="bookMark">
                <Layers3 size={22} />
              </span>
              <div className="bookIdentity">
                <div>
                  <b>{family.name}</b>
                  {scope === family.id && <Tag kind="ok">当前</Tag>}
                </div>
                <small>
                  合并视图 · {members.length} 个账本 · {accountCount} 个账户
                </small>
              </div>
              {actions(family)}
            </div>
            <div className="bookBranches">
              {included.length ? included.map(row) : <p>暂无参与合并的账本。打开下方开关即可加入。</p>}
            </div>
          </section>
          {!!separate.length && (
            <section className="separateBooks">
              <h3>不参与合并 · {separate.length}</h3>
              {separate.map(row)}
            </section>
          )}
          {task.alert}
          <div className="bookFooter">
            <small>每个账户按所属账本计入一次。调整合并范围不会改变已确认月报。</small>
            <button className="btn primary" disabled={busy} onClick={() => start()}>
              <Plus />
              新增账本
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
