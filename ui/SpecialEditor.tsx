import { useState } from 'react'
import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { categoryKey } from './accountFields'
import { Categories, RelatedAccounts } from './AccountOptions'
import {
  Actions,
  Dialog,
  Field,
  Loading,
  Note,
  Select,
  debts,
  isCoin,
  useBook,
  useTask,
  useWindowGuard,
} from './shared'
import { useResource } from './useResource'
import {
  kinds,
  icons,
  effects,
  type Section,
  type Kind,
  type SpecialCatalog,
  type PrivateToken,
} from './specials'
import { currencies, type Base } from './crypto'

export function SpecialEditor({ id }: { id?: string }) {
  const { data, error } = useResource<SpecialCatalog>('special')
  const section = data?.sections.find((s) => s.id === id)
  return (
    <Dialog large title={id ? '编辑专项' : '新增专项'} desc={section?.name}>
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

type Config = { form: Section; patch: (change: Partial<Section>) => void }
function toggle(keys: string[], key: string) {
  return keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]
}

function CategoryScope({ form, patch, add }: { add: () => void } & Config) {
  const { state } = useBook()
  const cats = Object.entries(state.categoryOptions).filter(([, c]) => !debts.includes(c.base))
  const accounts = state.positions.filter((p) => !p.closed && form.categories.includes(categoryKey(p)))
  return (
    <section className="specialBlock stack compact">
      <div className="row spaced wrap">
        <h3>关联账户分类</h3>
        <button type="button" className="link" onClick={add}>
          <Plus size={14} />
          新增分类
        </button>
      </div>
      <small>跨账本汇总在用账户，不重复计入净资产。</small>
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
      <div className="row wrap spaced">
        <small>
          已选 {form.categories.length} 类 · {accounts.length} 个账户
        </small>
      </div>
      {!!accounts.length && (
        <details>
          <summary>查看关联账户</summary>
          <RelatedAccounts accounts={accounts} />
        </details>
      )}
    </section>
  )
}

function InvestmentScope({ form, patch }: Config) {
  const { state } = useBook()
  const tokens = form.tokens || []
  const accounts = form.accounts || []
  const available = state.positions.filter((p) => !p.closed && isCoin(p.unit))
  const missing = accounts.filter((id) => !available.some((p) => p.id === id))
  const update = (i: number, change: Partial<PrivateToken>) =>
    patch({ tokens: tokens.map((t, j) => (j === i ? { ...t, ...change } : t)) })
  return (
    <>
      <section className="specialBlock stack compact">
        <h3>核算与核对</h3>
        <div className="formGrid">
          <Field label="默认核算口径">
            <Select
              name="默认核算口径"
              values={currencies}
              value={form.currency || 'CNY'}
              onChange={(v) => patch({ currency: v as Base })}
            />
          </Field>
          <Field label="持仓核对">
            <Select
              name="持仓核对"
              values={{ none: '仅看交易，不核对账户', all: '全部代币数量账户', selected: '指定代币数量账户' }}
              value={form.reconcile || 'none'}
              onChange={(v) => patch({ reconcile: v as Section['reconcile'] })}
            />
          </Field>
        </div>
        <small>只核对代币数量，不改账户余额。</small>
        {form.reconcile === 'selected' && (
          <>
            <div className="categoryChoices coinChoices">
              {available.map((p) => (
                <label className="check" key={p.id}>
                  <input
                    type="checkbox"
                    checked={accounts.includes(p.id)}
                    onChange={() => patch({ accounts: toggle(accounts, p.id) })}
                  />
                  <span>
                    {p.name}
                    <small>
                      {state.bookNames[p.book]} · {p.unit}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            {missing.length > 0 && (
              <div className="row wrap">
                <small>另有 {missing.length} 个账户已关闭或不再适用，已跳过。</small>
                <button
                  type="button"
                  className="link"
                  onClick={() => patch({ accounts: accounts.filter((id) => !missing.includes(id)) })}
                >
                  移除失效关联
                </button>
              </div>
            )}
            {!available.length && <small>还没有按代币数量记账的账户。可以先用「仅看交易」。</small>}
          </>
        )}
      </section>
      <section className="specialBlock stack compact">
        <div className="row spaced wrap">
          <h3>自定义代币</h3>
          <button
            type="button"
            className="link"
            disabled={tokens.length >= 100}
            onClick={() => patch({ tokens: [...tokens, { symbol: '', price: '' }] })}
          >
            <Plus size={14} />
            添加代币
          </button>
        </div>
        {tokens.length > 0 && <small>美元单价仅用于当前估值</small>}
        {tokens.map((t, i) => (
          <div key={i} className="specialToken">
            <Field label="代币代码">
              <input
                required
                maxLength={16}
                placeholder="如 AVAX"
                value={t.symbol}
                onChange={(e) => update(i, { symbol: e.target.value.toUpperCase(), update: true })}
              />
            </Field>
            <Field label="美元单价">
              <input
                inputMode="decimal"
                value={t.price}
                placeholder="选填"
                onChange={(e) => update(i, { price: e.target.value, update: true })}
              />
            </Field>
            <span>
              {!!t.price && <small>{t.update || !t.on ? '保存为今日报价' : t.on}</small>}
              {!!t.price && !!t.on && t.on !== state.today && !t.update && (
                <button className="link" type="button" onClick={() => update(i, { update: true })}>
                  沿用至今天
                </button>
              )}
            </span>
            <button
              type="button"
              className="link dangerText"
              aria-label={'移除代币 ' + (t.symbol || i + 1)}
              onClick={() => patch({ tokens: tokens.filter((_, j) => j !== i) })}
            >
              移除
            </button>
          </div>
        ))}
      </section>
    </>
  )
}
function Columns({ form, patch, defaults }: Config & { defaults: Record<string, string> }) {
  const update = (i: number, change: Partial<Section['extras'][number]>) =>
    patch({ extras: form.extras.map((r, j) => (i === j ? { ...r, ...change } : r)) })
  return (
    <section className="specialBlock stack compact">
      <details className="columnSettings" key={form.kind}>
        <summary>
          <span>编辑显示栏目</span>
          <small>
            显示 {Object.keys(defaults).length - form.hidden.length} / {Object.keys(defaults).length}
          </small>
        </summary>
        <div className="row wrap spaced">
          <small>隐藏的指标仍参与计算。</small>
          <button className="link" type="button" onClick={() => patch({ labels: {}, hidden: [] })}>
            <RotateCcw size={13} />
            恢复默认栏目
          </button>
        </div>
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
      <div className="row spaced wrap specialCustom">
        <h3>自定义栏目</h3>
        <button
          type="button"
          className="link"
          disabled={form.extras.length >= 30}
          onClick={() => patch({ extras: [...form.extras, { label: '', value: '' }] })}
        >
          <Plus size={14} />
          添加栏目
        </button>
      </div>

      {form.extras.map((r, i) => (
        <div className="extraRow" key={i}>
          <Field label="栏目名称">
            <input
              maxLength={18}
              required
              placeholder="如 复盘频率"
              value={r.label}
              onChange={(e) => update(i, { label: e.target.value })}
            />
          </Field>
          <Field label="栏目内容">
            <input
              maxLength={120}
              placeholder="如 每月一次"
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
    </section>
  )
}

function Editor({ data, initial }: { data: SpecialCatalog; initial?: Section }) {
  const { state, mutate, open } = useBook()
  const task = useTask()
  const [form, set] = useState<Section>(
    initial || { id: '', name: '', kind: 'summary', categories: [], labels: {}, hidden: [], extras: [] },
  )
  const [remove, ask] = useState(false)
  const [newCategory, addCategory] = useState(false)
  const [rev, updateRev] = useState(data.rev)
  const [drafts, remember] = useState<Partial<Record<Kind, Pick<Section, 'labels' | 'hidden'>>>>({})
  const locked = !!initial?.trades
  const stale = rev !== state.rev
  const patch = (change: Partial<Section>) => {
    set({ ...form, ...change })
    task.fail('')
  }
  useWindowGuard(
    initial
      ? form !== initial
      : !!form.name ||
          !!form.note ||
          !!form.categories.length ||
          !!form.tokens?.length ||
          !!form.extras.length,
  )
  function choose(kind: Kind) {
    if (kind === form.kind) return
    remember({ ...drafts, [form.kind]: { labels: form.labels, hidden: form.hidden } })
    patch({ kind, ...(drafts[kind] || { labels: {}, hidden: [] }) })
  }
  async function save() {
    const {
      id,
      name,
      kind,
      note,
      categories,
      labels,
      hidden,
      extras,
      currency,
      reconcile,
      accounts,
      tokens,
    } = form
    const scope =
      kind === 'crypto' ? { categories: [], currency, reconcile, accounts, tokens } : { categories }
    await mutate(
      'special',
      remove ? { id, remove, rev } : { id, name, kind, note, labels, hidden, extras, rev, ...scope },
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
      <form className="specialEditor stack" onSubmit={task.submit(save)}>
        <section className="specialBlock stack">
          <div className="specialBasics">
            <Field label="专项名称">
              <input
                required
                autoFocus
                maxLength={24}
                placeholder="给专项起个名字"
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            <Field label="专项说明">
              <input
                maxLength={160}
                placeholder="选填，显示在卡片标题下方"
                value={form.note || ''}
                onChange={(e) => patch({ note: e.target.value })}
              />
            </Field>
          </div>
          <div className="stack compact">
            <h3>专项类型</h3>
            <div className="specialTypes" role="group" aria-label="专项类型">
              {(Object.keys(kinds) as Kind[]).map((k) => {
                const Icon = icons[k]
                const active = k === form.kind
                return (
                  <button
                    key={k}
                    type="button"
                    aria-label={kinds[k]}
                    title={effects[k]}
                    aria-pressed={active}
                    disabled={locked && k !== 'crypto'}
                    onClick={() => choose(k)}
                  >
                    <span>
                      <Icon size={17} />
                      <b>{kinds[k]}</b>
                      {active && <Check size={14} />}
                    </span>
                  </button>
                )
              })}
            </div>
            {locked && <small>还有 {initial?.trades} 笔交易，转移或删除后可更换类型或删除专项。</small>}
            {initial && initial.kind !== form.kind && (
              <Note warn>切换后重置栏目与专用设置，保留原业务记录。</Note>
            )}
          </div>
        </section>
        {form.kind === 'crypto' ? (
          <InvestmentScope form={form} patch={patch} />
        ) : (
          <CategoryScope form={form} patch={patch} add={() => addCategory(true)} />
        )}
        <Columns form={form} patch={patch} defaults={data.fields[form.kind]} />
        <div className="specialFooter">
          {stale && !task.pending && <Note warn>账本有新改动，请重新打开专项核对后再保存。</Note>}
          {task.alert}
          <Actions label="保存专项" disabled={stale || task.pending || !form.name.trim()}>
            {initial && (
              <button
                type="button"
                className="link dangerText"
                disabled={locked || stale}
                title={locked ? '请先转移或删除本专项交易' : undefined}
                onClick={() => ask(true)}
              >
                <Trash2 size={14} />
                删除专项
              </button>
            )}
            <span className="grow" />
          </Actions>
        </div>
      </form>
      {newCategory && (
        <Categories
          kind="category"
          direction="asset"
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
