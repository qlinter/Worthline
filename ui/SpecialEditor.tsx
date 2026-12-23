import { useState } from 'react'
import { Actions, Dialog, Field, Loading, Note, Select, debts, useBook, useTask } from './shared'
import { useResource } from './useResource'

export const kinds = { summary: '账户汇总', goal: '目标管理', budget: '预算与消费', returns: '投入与回收' }
export type Section = {
  id: string
  name: string
  kind: keyof typeof kinds
  categories: string[]
  labels: Record<string, string>
  extras: { label: string; value: string }[]
  hidden: string[]
  removed: boolean
}
export type SpecialCatalog = {
  sections: Section[]
  fields: Record<Section['kind'], Record<string, string>>
  rev: number
}
export type Metrics = { labels: Record<string, string>; hidden: string[] }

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
      removed: false,
    },
  )
  const [remove, ask] = useState(false)
  const defaults = data.fields[form.kind]
  const cats = Object.entries(state.categoryOptions).filter(([, c]) => !debts.includes(c.base))
  const accounts = state.positions.filter(
    (p) => !p.closed && form.categories.includes(p.categoryKey || p.category),
  )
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
      { id, name, kind, categories, labels, hidden, extras, remove, rev: data.rev },
      remove ? '专项已删除，账户和历史记录已保留' : '专项已保存',
    )
    open(null)
  }
  if (remove)
    return (
      <form className="stack" onSubmit={task.submit(save)}>
        <Note warn>删除「{initial?.name}」后，账户、余额和明细都会保留，可从已删除专项中恢复。</Note>
        {task.alert}
        <Actions label="确认删除" cancel={() => ask(false)} disabled={task.pending} />
      </form>
    )
  return (
    <form className="stack" onSubmit={task.submit(save)}>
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
        <Field label="管理方式">
          <Select
            name="管理方式"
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
      {initial && initial.kind !== form.kind && <small>原有记录会保留，切回原管理方式即可查看。</small>}
      <div className="stack compact">
        <div className="row spaced wrap">
          <h3>关联账户分类</h3>
          <small>
            跨账本归集 · 已选 {form.categories.length} 类 · {accounts.length} 个账户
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
            <div className="scrollList">
              {accounts.map((p) => (
                <div key={p.id} className="pair">
                  <span>{p.name}</span>
                  <small>
                    {state.bookNames[p.book]} · {state.categoryOptions[p.categoryKey || p.category]?.name}
                  </small>
                </div>
              ))}
            </div>
          </details>
        )}
        {!form.categories.length && <small>未关联分类时不统计账户金额。可在「账户与资产」中创建分类。</small>}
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
              <input maxLength={120} value={r.value} onChange={(e) => update(i, { value: e.target.value })} />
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
  )
}
