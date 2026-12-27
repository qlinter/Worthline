import { countLabel, tx } from './i18n'
import { portfolioName } from './displayLabels'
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

export function SpecialEditor({ id }: { id?: string }) {
  const { data, error } = useResource<SpecialCatalog>('special')
  const section = data?.sections.find((s) => s.id === id)
  return (
    <Dialog large title={id ? tx('编辑专项') : tx('新增专项')} desc={section && portfolioName(section)}>
      {error ? (
        <Note warn>{error}</Note>
      ) : !data ? (
        <Loading />
      ) : id && !section ? (
        <Note warn>{tx('专项已更新，请重新打开。')}</Note>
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
        <h3>{tx('关联账户分类')}</h3>
        <button type="button" className="link" onClick={add}>
          <Plus size={14} />
          {tx('新增分类')}
        </button>
      </div>
      <small>{tx('跨账本汇总在用账户，不重复计入净资产。')}</small>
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
          {tx('已选')} {form.categories.length} {tx('类 ·')} {accounts.length}{' '}
          {countLabel(accounts.length, '个账户')}
        </small>
      </div>
      {!!accounts.length && (
        <details>
          <summary>{tx('查看关联账户')}</summary>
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
  const available = state.positions.filter((p) => !p.closed && isCoin(state, p.unit))
  const missing = accounts.filter((id) => !available.some((p) => p.id === id))
  const update = (i: number, change: Partial<PrivateToken>) =>
    patch({ tokens: tokens.map((t, j) => (j === i ? { ...t, ...change } : t)) })
  return (
    <>
      <section className="specialBlock stack compact">
        <Field label={tx('持仓核对')}>
          <Select
            name={tx('持仓核对')}
            values={{
              none: tx('仅看交易，不核对账户'),
              all: tx('全部代币数量账户'),
              selected: tx('指定代币数量账户'),
            }}
            value={form.reconcile || 'none'}
            onChange={(v) => patch({ reconcile: v as Section['reconcile'] })}
          />
        </Field>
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
                <small>
                  {tx('另有')} {missing.length} {tx('个账户已关闭或不再适用，已跳过。')}
                </small>
                <button
                  type="button"
                  className="link"
                  onClick={() => patch({ accounts: accounts.filter((id) => !missing.includes(id)) })}
                >
                  {tx('移除失效关联')}
                </button>
              </div>
            )}
            {!available.length && <small>{tx('还没有按代币数量记账的账户。可以先用「仅看交易」。')}</small>}
          </>
        )}
      </section>
      <section className="specialBlock stack compact">
        <div className="row spaced wrap">
          <h3>{tx('自定义代币')}</h3>
          <button
            type="button"
            className="link"
            disabled={tokens.length >= 100}
            onClick={() => patch({ tokens: [...tokens, { symbol: '', price: '' }] })}
          >
            <Plus size={14} />
            {tx('添加代币')}
          </button>
        </div>
        {tokens.length > 0 && <small>{tx('美元单价仅用于当前估值')}</small>}
        {tokens.map((t, i) => (
          <div key={i} className="specialToken">
            <Field label={tx('代币代码')}>
              <input
                required
                maxLength={16}
                placeholder={tx('如 AVAX')}
                value={t.symbol}
                onChange={(e) => update(i, { symbol: e.target.value.toUpperCase(), update: true })}
              />
            </Field>
            <Field label={tx('美元单价')}>
              <input
                inputMode="decimal"
                value={t.price}
                placeholder={tx('选填')}
                onChange={(e) => update(i, { price: e.target.value, update: true })}
              />
            </Field>
            <span>
              {!!t.price && <small>{t.update || !t.on ? tx('保存为今日报价') : t.on}</small>}
              {!!t.price && !!t.on && t.on !== state.today && !t.update && (
                <button className="link" type="button" onClick={() => update(i, { update: true })}>
                  {tx('沿用至今天')}
                </button>
              )}
            </span>
            <button
              type="button"
              className="link dangerText"
              aria-label={tx('移除代币 {0}', t.symbol || i + 1)}
              onClick={() => patch({ tokens: tokens.filter((_, j) => j !== i) })}
            >
              {tx('移除')}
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
          <span>{tx('编辑显示栏目')}</span>{' '}
          <small>
            {tx('显示')} {Object.keys(defaults).length - form.hidden.length} / {Object.keys(defaults).length}
          </small>
        </summary>
        <div className="row wrap spaced">
          <small>{tx('隐藏的指标仍参与计算。')}</small>
          <button className="link" type="button" onClick={() => patch({ labels: {}, hidden: [] })}>
            <RotateCcw size={13} />
            {tx('恢复默认栏目')}
          </button>
        </div>
        <div className="formGrid">
          {Object.entries(defaults).map(([k, raw]) => {
            const v = tx(raw)
            return (
              <div className="columnRow" key={k}>
                <input
                  type="checkbox"
                  aria-label={tx('显示{0}', v)}
                  checked={!form.hidden.includes(k)}
                  onChange={() => patch({ hidden: toggle(form.hidden, k) })}
                />
                <Field label={v}>
                  <input
                    maxLength={18}
                    aria-label={tx('{0}栏目名称', v)}
                    value={form.labels[k] ?? v}
                    placeholder={v}
                    onChange={(e) => patch({ labels: { ...form.labels, [k]: e.target.value } })}
                  />
                </Field>
              </div>
            )
          })}
        </div>
      </details>
      <div className="row spaced wrap specialCustom">
        <h3>{tx('自定义栏目')}</h3>
        <button
          type="button"
          className="link"
          disabled={form.extras.length >= 30}
          onClick={() => patch({ extras: [...form.extras, { label: '', value: '' }] })}
        >
          <Plus size={14} />
          {tx('添加栏目')}
        </button>
      </div>

      {form.extras.map((r, i) => (
        <div className="extraRow" key={i}>
          <Field label={tx('栏目名称')}>
            <input
              maxLength={18}
              required
              placeholder={tx('如 复盘频率')}
              value={r.label}
              onChange={(e) => update(i, { label: e.target.value })}
            />
          </Field>
          <Field label={tx('栏目内容')}>
            <input
              maxLength={120}
              placeholder={tx('如 每月一次')}
              value={r.value}
              onChange={(e) => update(i, { value: e.target.value })}
            />
          </Field>
          <button
            type="button"
            className="link dangerText"
            onClick={() => patch({ extras: form.extras.filter((_, j) => j !== i) })}
          >
            {tx('移除')}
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
    const { id, name, kind, note, categories, labels, hidden, extras, reconcile, accounts, tokens } = form
    const scope = kind === 'crypto' ? { categories: [], reconcile, accounts, tokens } : { categories }
    await mutate(
      'special',
      remove ? { id, remove, rev } : { id, name, kind, note, labels, hidden, extras, rev, ...scope },
      remove ? tx('专项已删除，账户和余额未变') : tx('专项已保存'),
    )
    open(null)
  }
  if (remove)
    return (
      <form className="stack" onSubmit={task.submit(save)}>
        <Note warn>
          {tx('删除「')}
          {initial && portfolioName(initial)}
          {tx('」后无法撤销。账户和余额会保留，新建同名专项也不会带回原记录。')}
        </Note>
        {task.alert}
        <Actions label={tx('确认删除')} cancel={() => ask(false)} disabled={task.pending} />
      </form>
    )
  return (
    <>
      <form className="specialEditor stack" onSubmit={task.submit(save)}>
        <section className="specialBlock stack">
          <div className="specialBasics">
            <Field label={tx('专项名称')}>
              <input
                required
                autoFocus
                maxLength={24}
                placeholder={tx('给专项起个名字')}
                value={portfolioName(form)}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            <Field label={tx('专项说明')}>
              <input
                maxLength={160}
                placeholder={tx('选填，显示在卡片标题下方')}
                value={form.note || ''}
                onChange={(e) => patch({ note: e.target.value })}
              />
            </Field>
          </div>
          <div className="stack compact">
            <h3>{tx('专项类型')}</h3>
            <div className="specialTypes" role="group" aria-label={tx('专项类型')}>
              {(Object.keys(kinds) as Kind[]).map((k) => {
                const Icon = icons[k]
                const active = k === form.kind
                return (
                  <button
                    key={k}
                    type="button"
                    aria-label={tx(kinds[k])}
                    title={tx(effects[k])}
                    aria-pressed={active}
                    disabled={locked && k !== 'crypto'}
                    onClick={() => choose(k)}
                  >
                    <span>
                      <Icon size={17} />
                      <b>{tx(kinds[k])}</b>
                      {active && <Check size={14} />}
                    </span>
                  </button>
                )
              })}
            </div>
            {locked && (
              <small>
                {tx('还有')} {initial?.trades} {tx('笔交易，转移或删除后可更换类型或删除专项。')}
              </small>
            )}
            {initial && initial.kind !== form.kind && (
              <Note warn>{tx('切换后重置栏目与专用设置，保留原业务记录。')}</Note>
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
          {stale && !task.pending && <Note warn>{tx('账本有新改动，请重新打开专项核对后再保存。')}</Note>}
          {task.alert}
          <Actions label={tx('保存专项')} disabled={stale || task.pending || !form.name.trim()}>
            {initial && (
              <button
                type="button"
                className="link dangerText"
                disabled={locked || stale}
                title={locked ? tx('请先转移或删除本专项交易') : undefined}
                onClick={() => ask(true)}
              >
                <Trash2 size={14} />
                {tx('删除专项')}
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
