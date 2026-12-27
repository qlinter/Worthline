import { countLabel, tx } from './i18n'
import { bookName } from './displayLabels'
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
      {
        ...edit,
        remove: confirm,
        education,
        name: education && edit.name === tx('教育基金') ? '教育基金' : edit.name,
      },
      confirm ? tx('账本已删除，历史月报已保留') : tx('账本已保存'),
    )
    if (create && result.id) create.added(result.id)
    close()
  }
  const blocked =
    current &&
    (Object.keys(owners).length === 1
      ? tx('请至少保留一个账本。')
      : current.accounts
        ? tx('请先移走或关闭该账本中的账户。')
        : current.allocated
          ? tx('请先解除账户的划拨比例。')
          : current.entries
            ? tx('请先调整重大资产变动的归属。')
            : current.plans
              ? tx('请先处理未完成的收支计划。')
              : '')
  function actions(b: Book) {
    return (
      <div className="bookActions">
        <button
          type="button"
          className="link"
          disabled={busy}
          aria-label={tx('查看{0}的账户', state.bookNames[b.id])}
          onClick={() => go('accounts', b.id)}
        >
          {tx('查看账户')}
        </button>
        <button
          type="button"
          className="icon"
          disabled={busy}
          title={tx('编辑账本')}
          aria-label={tx('编辑账本 {0}', state.bookNames[b.id])}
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
            <b>{state.bookNames[b.id]}</b>
            {scope === b.id && <Tag kind="ok">{tx('当前')}</Tag>}
          </div>
          {accounts.length ? (
            <details>
              <summary aria-label={tx('查看{0}的直属账户', state.bookNames[b.id])}>
                <ChevronRight size={14} />
                {b.accounts} {countLabel(b.accounts, '个账户')}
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
            <small>{tx('暂无直属账户')}</small>
          )}
          {!!b.allocated && (
            <small>
              {tx('另有')} {b.allocated} {countLabel(b.allocated, '个账户划入份额，合并时按原账本计入')}
            </small>
          )}
        </div>
        {actions(b)}
        <button
          className="bookSwitch"
          role="switch"
          type="button"
          disabled={busy || task.pending}
          aria-label={tx('{0}参与合并', state.bookNames[b.id])}
          aria-checked={b.included}
          title={b.included ? tx('移出合并范围') : tx('纳入合并范围')}
          onClick={() =>
            task.run(async () => {
              await mutate(
                'book',
                { id: b.id, included: !b.included, rev: state.rev },
                state.bookNames[b.id] + (b.included ? tx('已移出合并范围') : tx('已纳入合并范围')),
              )
            })
          }
        >
          <span aria-hidden />
          {b.included ? tx('已合并') : tx('未合并')}
        </button>
      </div>
    )
  }
  return (
    <Dialog
      title={edit ? (edit.id ? tx('编辑账本') : tx('新增账本')) : tx('管理账本')}
      close={edit ? close : undefined}
    >
      {edit ? (
        <form className="stack compact" onSubmit={task.submit(save)}>
          <Field label={tx('账本名称')}>
            <input
              autoFocus
              required={!confirm}
              disabled={confirm || task.pending}
              maxLength={24}
              value={edit.id && edit.name ? bookName(edit.id, edit.name) : edit.name}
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
                {tx('参与合并')}
              </label>
              <small>
                {edit.included
                  ? tx('此账本的直属账户会计入「{0}」。', state.bookNames.family)
                  : tx('此账本单独统计，账户不计入「{0}」。', state.bookNames.family)}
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
                    if (e.target.checked && !edit.name.trim()) set({ ...edit, name: tx('教育基金') })
                  }}
                />
                {tx('启用教育基金划拨')}
              </label>
              <small>{tx('可按比例划入其他账户的资产。仅适用于一个账本，创建后不能切换类型。')}</small>
            </div>
          )}
          {confirm && <Note warn>{blocked || tx('删除后无法撤销，已确认的月报会保留。')}</Note>}
          {task.alert}
          <Actions
            label={confirm ? tx('确认删除') : tx('保存账本')}
            disabled={task.pending || (!confirm && !edit.name.trim()) || !!(confirm && blocked)}
            cancel={confirm ? () => ask(false) : close}
          >
            {current && !combined && !confirm && (
              <button className="link dangerText" type="button" onClick={() => ask(true)}>
                {tx('删除账本')}
              </button>
            )}
            <span className="grow" />
          </Actions>
        </form>
      ) : (
        <div className="bookList">
          <section aria-label={tx('合并范围')}>
            <div className="bookRoot">
              <span className="bookMark">
                <Layers3 size={22} />
              </span>
              <div className="bookIdentity">
                <div>
                  <b>{state.bookNames.family}</b>
                  {scope === family.id && <Tag kind="ok">{tx('当前')}</Tag>}
                </div>
                <small>
                  {tx('合并视图 ·')} {members.length} {countLabel(members.length, '个账本 ·')} {accountCount}{' '}
                  {countLabel(accountCount, '个账户')}
                </small>
              </div>
              {actions(family)}
            </div>
            <div className="bookBranches">
              {included.length ? (
                included.map(row)
              ) : (
                <p>{tx('暂无参与合并的账本。打开下方开关即可加入。')}</p>
              )}
            </div>
          </section>
          {!!separate.length && (
            <section className="separateBooks">
              <h3>
                {tx('不参与合并 ·')} {separate.length}
              </h3>
              {separate.map(row)}
            </section>
          )}
          {task.alert}
          <div className="bookFooter">
            <small>{tx('每个账户按所属账本计入一次。调整合并范围不会改变已确认月报。')}</small>
            <button className="btn primary" disabled={busy} onClick={() => start()}>
              <Plus />
              {tx('新增账本')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
