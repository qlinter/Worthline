import { useState } from 'react'
import { categoryKey } from './accountFields'
import type { SpecialLink } from './types'
import { Categories, RelatedAccounts } from './AccountOptions'
import { Actions, Dialog, Field, Loading, Note, Select, debts, useBook, useTask } from './shared'
import { useResource } from './useResource'

export const kinds = { summary: '账户汇总', goal: '目标管理', budget: '预算与消费', returns: '投入与回收' }
const effects = {
  summary: '汇总关联账户的价值。',
  goal: '跟踪目标金额、进度和缺口。',
  budget: '按月记录预算、消费和超支。',
  returns: '按账户记录投入与回收，计算回报。',
}
export type Section = SpecialLink & {
  labels: Record<string, string>
  extras: { label: string; value: string }[]
  hidden: string[]
}
export type SpecialCatalog = {
  sections: Section[]
  fields: Record<Section['kind'], Record<string, string>>
  rev: number
}
export type Metrics = Pick<Section, 'labels' | 'hidden'>

export function SpecialEditor({ id }: { id?: string }) {
  const { data, error } = useResource<SpecialCatalog>('special')
  const section = data?.sections.find((s) => s.id === id)
  return (
    <Dialog large title={id ? '编辑专项' : '新增专项'}>
      {error ? (
        <Note warn>{error}</Note>
      ) : !data ? (
        <Loading />
      ) : id && !section ? (
        <Note warn>专项已更新，请重新打开。</Note>
      ) : (
        <Editor data={data} initial={section} />
      )}
    </Dialog>
  )
}

function Editor({ data, initial }: { data: SpecialCatalog; initial?: Section }) {
  const { state, mutate, open } = useBook()
  const task = useTask()
  const [form, set] = useState<Section>(
    initial || {
      id: '',
      name: '',
      kind: 'summary',
      categories: [],
      labels: {},
      hidden: [],
      extras: [],
    },
  )
  const [remove, ask] = useState(false)
  const [newCategory, addCategory] = useState(false)
  const [rev, updateRev] = useState(data.rev)
  const defaults = data.fields[form.kind]
  const cats = Object.entries(state.categoryOptions).filter(([, c]) => !debts.includes(c.base))
  const accounts = state.positions.filter((p) => !p.closed && form.categories.includes(categoryKey(p)))
  function toggle(keys: string[], key: string) {
    return keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]
  }
  const patch = (change: Partial<Section>) => {
    set({ ...form, ...change })
    task.fail('')
  }
  const update = (i: number, change: Partial<Section['extras'][number]>) =>
    patch({ extras: form.extras.map((r, j) => (i === j ? { ...r, ...change } : r)) })
  async function save() {
    const { id, name, kind, categories, labels, hidden, extras } = form
    await mutate(
      'special',
      { id, name, kind, categories, labels, hidden, extras, remove, rev },
      remove ? '专项已删除，账户和余额未变' : '专项已保存',
    )
    open(null)
  }
  if (remove)
    return (
      <form className="stack" onSubmit={task.submit(save)}>
        <Note warn>删除「{initial?.name}」后无法撤销。账户和余额会保留，新建同名专项也不会带回原记录。</Note>
        {task.alert}
        <Actions label="确认删除" cancel={() => ask(false)} disabled={task.pending} />
      </form>
    )
  return (
    <>
      <form className="stack specialEditor" onSubmit={task.submit(save)}>
        <div className="formGrid">
          <Field label="专项名称">
            <input
              required
              autoFocus
              maxLength={24}
              value={form.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label="专项功能" hint={effects[form.kind]}>
            <Select
              name="专项功能"
              values={kinds}
              value={form.kind}
              onChange={(v) =>
                patch({
                  kind: v as Section['kind'],
                  labels: initial?.kind === v ? initial.labels : {},
                  hidden: initial?.kind === v ? initial.hidden : [],
                })
              }
            />
          </Field>
        </div>
        {initial && initial.kind !== form.kind && <small>原有记录会保留，切回原功能即可查看。</small>}
        <div className="stack compact">
          <div className="row spaced wrap">
            <div className="row wrap">
              <h3>关联账户分类</h3>
              <button type="button" className="link" onClick={() => addCategory(true)}>
                新增分类
              </button>
            </div>
            <small>
              跨账本汇总 · 已选 {form.categories.length} 类 · {accounts.length} 个账户
            </small>
          </div>
          <div className="categoryChoices">
            {cats.map(([key, c]) => (
              <label key={key} className="check">
                <input
                  type="checkbox"
                  checked={form.categories.includes(key)}
                  onChange={() => patch({ categories: toggle(form.categories, key) })}
                />
                <span>{c.name}</span>
              </label>
            ))}
          </div>
          {!!accounts.length && (
            <details>
              <summary>查看关联账户</summary>
              <RelatedAccounts accounts={accounts} />
            </details>
          )}
          {!form.categories.length && <small>选择分类后，即可汇总该类账户的余额。</small>}
        </div>
        {!!Object.keys(defaults).length && (
          <details className="columnSettings">
            <summary>编辑显示栏目</summary>
            <div className="formGrid">
              {Object.entries(defaults).map(([k, v]) => (
                <div className="columnRow" key={k}>
                  <input
                    type="checkbox"
                    aria-label={'显示' + v}
                    checked={!form.hidden.includes(k)}
                    onChange={() => patch({ hidden: toggle(form.hidden, k) })}
                  />
                  <Field label={v}>
                    <input
                      maxLength={18}
                      aria-label={v + '栏目名称'}
                      value={form.labels[k] ?? v}
                      placeholder={v}
                      onChange={(e) => patch({ labels: { ...form.labels, [k]: e.target.value } })}
                    />
                  </Field>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="stack compact">
          <div className="row spaced wrap">
            <h3>自定义栏目</h3>
            <button
              type="button"
              className="link"
              onClick={() => patch({ extras: [...form.extras, { label: '', value: '' }] })}
            >
              添加栏目
            </button>
          </div>
          {form.extras.map((r, i) => (
            <div className="extraRow" key={i}>
              <Field label="栏目名称">
                <input
                  maxLength={18}
                  required
                  value={r.label}
                  onChange={(e) => update(i, { label: e.target.value })}
                />
              </Field>
              <Field label="栏目内容">
                <input
                  maxLength={120}
                  value={r.value}
                  onChange={(e) => update(i, { value: e.target.value })}
                />
              </Field>
              <button
                type="button"
                className="link dangerText"
                onClick={() => patch({ extras: form.extras.filter((_, j) => j !== i) })}
              >
                移除
              </button>
            </div>
          ))}
        </div>
        {task.alert}
        <Actions label="保存专项" disabled={task.pending || !form.name.trim()}>
          {initial && (
            <button type="button" className="link dangerText" onClick={() => ask(true)}>
              删除专项
            </button>
          )}
          <span className="grow" />
        </Actions>
      </form>
      {newCategory && (
        <Categories
          kind="category"
          categoryType="asset"
          newForSpecial={rev}
          close={() => addCategory(false)}
          applied={(id, _, updated) => {
            updateRev(updated)
            patch({ categories: [...form.categories, id] })
          }}
        />
      )}
    </>
  )
}
