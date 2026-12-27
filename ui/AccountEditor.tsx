import { isEnglish, tx } from './i18n'
import { storedPercent } from './amounts'
import { RuleHint } from './Help'
import { useId, useState, useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { BookManager } from './BookManager'
import { Categories, type OptionKind } from './AccountOptions'
import { entryMethod } from './categoryMethods'
import {
  useBook,
  Field,
  Dialog,
  Actions,
  Note,
  Select,
  isCoin,
  debts,
  UnitAmount,
  useTask,
  useEditGuard,
} from './shared'
import {
  allocationPurpose,
  categoryKey,
  defaultOwner,
  linkedSpecials,
  optionLabels,
  preferredOption,
  purposeFields,
} from './accountFields'
import type { AccountFocus, Scope, Line } from './types'

const labels = {
  name: '账户名称',
  institution: '机构',
  area: '地区细分',
  custody: '托管方式',
  wallet: '账户标识',
  redeemDays: '赎回天数',
  calcRule: '计算规则',
  recovered: '累计回收',
  category: '分类',
  book: '所属账本',
  region: '地区',
  use: '资金限制',
  unit: '货币 / 单位',
  due: '到期日',
  note: '备注',
  share: '划拨比例',
  cost: '累计投入',
  equity: '持股比例',
  network: '网络',
  renew: '到期续存',
  certain: '确认收回',
}
type EditField = keyof typeof labels
const fields = Object.keys(labels) as EditField[]

export function DeletedAccount() {
  return (
    <Dialog title={tx('账户已删除')}>
      <p>{tx('该账户已从列表删除。')}</p>
    </Dialog>
  )
}

export function EditAccount({
  id,
  category,
  fallback,
  focus,
}: {
  id?: string
  category?: string
  fallback?: Line
  focus?: AccountFocus
}) {
  const { state, scope, open, mutate, setScope } = useBook()
  const found = state.positions.find((p) => p.id === id)
  const [opened] = useState(found)
  const p = found || opened
  const unavailable = id && (!found || found.closed)
  const balance = id ? state.positionBalances[id] : undefined
  const line = balance || fallback
  const task = useTask()
  const preferred = category || '活期'
  const [managing, manage] = useState<OptionKind | 'book'>()
  const freeKey = preferredOption(state.useOptions, '自由') || ''
  const defaultUse = { use: freeKey ? '自由' : '', useKey: freeKey === '自由' ? '' : freeKey }
  const initial =
    preferredOption(state.categoryOptions, preferred) ||
    (!category ? Object.keys(state.categoryOptions)[0] : undefined)
  const initialCategory = p?.category || (initial ? state.categoryOptions[initial].base : preferred)
  const initialRule = p?.calcRule || state.categoryRules[initialCategory]
  const isCardDefault = (key?: string) =>
    key === '球星卡' && state.categoryOptions[key]?.name === tx('球星卡')
  const latest = {
    name: p?.name || (isCardDefault(category) ? 'Card Vault' : ''),
    institution: p?.institution || '',
    area: p?.area || '',
    custody: p?.custody || '',
    wallet: p?.wallet || '',
    redeemDays: p?.redeemDays || p?.redeemConfirmed ? String(p.redeemDays) : '',
    calcRule: initialRule,
    recovered: p?.recovered || '',
    categoryKey: p ? p.categoryKey || '' : initial && !state.categories.includes(initial) ? initial : '',
    category: initialCategory,
    book: p?.book || defaultOwner(state),
    region: p?.region || 'Onshore',
    use: p ? p.use : defaultUse.use,
    useKey: p ? p.useKey || '' : defaultUse.useKey,
    unit: p?.unit || 'CNY',
    value: '',
    on: state.today,
    due: p?.due || '',
    note: p?.note || '',
    basis: '',
    share: p?.share || '0',
    cost: p?.cost || '',
    equity: p?.equity || '',
    network: p?.network || '',
    renew: initialRule === '定存' && !!p?.renew,
    certain: initialRule === '应收' && !!p?.certain,
  }
  const [form, set] = useState(latest)
  const amountInput = useRef<HTMLInputElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!id) return
    const target = focus && amountInput.current?.form?.elements.namedItem(focus)
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
      target.focus()
      if (target instanceof HTMLInputElement && target.type === 'text') target.select()
    } else amountInput.current?.focus({ preventScroll: true })
  }, [id, focus])
  const [original, rebase] = useState(form)
  const [initialBalance, acceptBalance] = useState(balance)
  // The option ID and its calculation base always travel together.
  function value(row: typeof form, key: EditField) {
    if (key === 'category') return categoryKey(row)
    if (key === 'use') return row.useKey || row.use
    return row[key]
  }
  function display(row: typeof form, key: EditField) {
    const item = value(row, key)
    if (typeof item === 'boolean') return tx(item ? '是' : '否')
    if (!item) return tx('未填')
    if (key === 'category') return state.categoryOptions[item]?.name || row.category
    if (key === 'use') return state.useOptions[item]?.name || row.use
    if (key === 'custody') return state.custodyOptions[item]?.name || tx('已删除')
    if (key === 'book') return state.bookNames[item] || tx('已删除')
    if (key === 'calcRule') return state.ruleNames.category[item]
    if (key === 'share' || key === 'equity') return Number.isFinite(+item) ? storedPercent(item) : item
    return item
  }
  const edited = (k: EditField) => value(form, k) !== value(original, k)
  const changed = fields.some(edited)
  const hasAmount = !!form.value.trim()
  const { dismiss, saved } = useEditGuard(
    changed || hasAmount || !!form.basis.trim() || form.on !== original.on,
  )
  // Compare the opened account, not the whole vault: creating an option inside
  // the editor or editing another account should not invalidate this draft.
  const incoming = p
    ? fields.filter((k) => value(latest, k) !== value(original, k) && value(latest, k) !== value(form, k))
    : []
  const overlaps = incoming.filter(edited)
  const balanceChanged =
    hasAmount &&
    (initialBalance?.last !== balance?.last ||
      initialBalance?.historyRev !== balance?.historyRev ||
      initialBalance?.observation !== balance?.observation ||
      initialBalance?.base !== balance?.base)
  const conflict = incoming.length > 0 || balanceChanged
  const earlier = hasAmount && line && form.on < line.checked
  const patch = (v: Partial<typeof form>) => set((f) => ({ ...f, ...v }))
  const categoryId = categoryKey(form)
  const linked = linkedSpecials(state, categoryId, { id, unit: form.unit })
  const debt = debts.includes(form.category),
    store = linked.some((s) => s.kind === 'returns'),
    cards = isCardDefault(categoryId)
  function ruleForCategory(next: string) {
    if (p && form.calcRule !== state.categoryRules[form.category]) return form.calcRule
    return state.categoryRules[next]
  }
  const values = optionLabels(
    state.categoryOptions,
    (base) => !p || debts.includes(base) === debts.includes(p.category),
  )
  const correction = p && (p.book !== form.book || p.unit !== form.unit)
  const [confirmed, confirm] = useState('')
  const correctionKey = form.book + '/' + form.unit
  function review(keepMine: boolean) {
    const merge = incoming.filter((k) => !keepMine || !edited(k))
    patch({
      ...Object.fromEntries(merge.map((k) => [k, latest[k]])),
      ...(merge.includes('category') ? { categoryKey: latest.categoryKey } : {}),
      ...(merge.includes('use') ? { useKey: latest.useKey } : {}),
    })
    rebase(latest)
    acceptBalance(balance)
    confirm('')
    task.fail('')
    amountInput.current?.focus()
  }

  const held = scope === 'edu' && form.book !== 'edu' && Number(form.share) > 0
  const opening = !!p && state.withReturns.includes(p.id)
  const [expanded, expand] = useState(focus === 'custody' || focus === 'area' || focus === 'use')
  // If another tab deleted an open account, keep this draft visible for copying.
  if (id && !p) return <DeletedAccount />
  if (!p && !initial)
    return (
      <Dialog title={tx('添加账户')}>
        <Note>{category ? tx('请先新建支持「{0}」的分类。', category) : tx('请先新建分类。')}</Note>
        <div className="actions">
          <button className="btn primary" onClick={() => open({ type: 'categories' })}>
            {tx('管理分类')}
          </button>
        </div>
      </Dialog>
    )
  const purposeKey = form.useKey || form.use
  const needUse = !debt && !state.useOptions[purposeKey]
  const compact = !p && cards && category === '球星卡' && !expanded && !needUse
  function selectPurpose(id: string, base: string) {
    if (!id) {
      patch({ use: '', useKey: '' })
      return
    }
    patch(purposeFields(form, id, base))
  }
  function selectBook(book: Scope) {
    patch({
      book,
      share:
        book === p?.book && form.use === p.use
          ? p.share
          : book !== 'edu' && form.use === allocationPurpose
            ? '100'
            : '0',
    })
  }
  function selectCategory(id: string, next: string) {
    patch({
      categoryKey: id === next ? '' : id,
      category: next,
      calcRule: ruleForCategory(next),
      ...(!p && !form.name && isCardDefault(id) ? { name: 'Card Vault' } : {}),
      ...(!p && cards && id !== '球星卡' && form.name === 'Card Vault' ? { name: '' } : {}),
      ...(debts.includes(next) ? { share: '0', use: '自由', useKey: '' } : debt ? defaultUse : {}),
      unit: isCoin(state, form.unit) && next !== 'crypto' ? 'CNY' : form.unit,
    })
  }
  const defaultRule = state.categoryRules[form.category]
  const method = entryMethod(form.category, defaultRule)
  const overridden = form.calcRule !== defaultRule
  const balanceFields = (
    <>
      <Field label={isCoin(state, form.unit) ? tx('代币数量') : method.amount}>
        <input
          inputMode="decimal"
          ref={amountInput}
          autoFocus={compact}
          required={!p || !!form.basis.trim()}
          value={form.value}
          placeholder={p ? tx('留空不改') : tx('请输入数字，允许 0')}
          onChange={(e) => patch({ value: e.target.value })}
        />
      </Field>
      <Field label={tx('余额核对日')}>
        <input
          type="date"
          value={form.on}
          min={p?.start}
          max={state.today}
          required
          onChange={(e) => patch({ on: e.target.value })}
        />
      </Field>
      {earlier && (
        <div className="wide">
          <Note warn>{tx('补录不影响后续实数和已确认报表。')}</Note>
        </div>
      )}
      {(store || (p && (hasAmount || form.basis))) && (
        <Field wide label={store ? tx('本次估值依据') : tx('本次说明（选填）')}>
          <input
            maxLength={500}
            value={form.basis}
            onChange={(e) => patch({ basis: e.target.value })}
            placeholder={
              store
                ? tx('如 按成本暂估、当季权益估值')
                : cards
                  ? tx('如 Card Vault 月末总值')
                  : tx('如 月末对账单')
            }
          />
        </Field>
      )}
    </>
  )
  return (
    <>
      <Dialog
        title={p ? tx('编辑与核对') : tx('添加账户')}
        close={dismiss}
        desc={
          held
            ? tx('请填账户全额，{0}按比例分配。', state.bookNames.edu)
            : debt
              ? tx('未偿余额填正数，还清填 0。')
              : undefined
        }
      >
        <form
          className="accountEditor"
          onSubmit={task.submit(async () => {
            if (unavailable || conflict) return
            if (p && !changed) {
              if (!hasAmount) return
              await mutate(
                'balance',
                { id, on: form.on, value: form.value, basis: form.basis },
                earlier ? tx('已补录历史余额') : tx('账户已更新'),
              )
              open(null)
              return
            }
            await mutate(
              'position',
              {
                ...form,
                redeemDays: form.calcRule === '理财' ? form.redeemDays.trim() : '',
                value: form.value.trim(),
                id,
                confirmCorrection: !!correction && confirmed === correctionKey,
              },
              p ? tx('账户已更新') : tx('已添加 {0}', form.name),
            )
            // A successful save may switch books before React unmounts the editor.
            saved()
            if (
              (!p || p.book !== form.book) &&
              (scope === 'family' ? !state.members.includes(form.book) : scope !== form.book) &&
              !held
            )
              setScope(form.book)
            open(null)
          })}
        >
          {p && line && (
            <div className="pair currentBalance">
              <span>
                {tx('当前全额 ·')} {line.checked}
              </span>
              <b>
                <UnitAmount value={line.base} unit={p.unit} />
              </b>
            </div>
          )}
          <div className="formGrid">
            {p && balanceFields}
            <Field label={tx('账户名称')}>
              <input
                autoFocus={!p && !compact}
                required
                placeholder={cards ? tx('如 Card Vault') : tx('如 工资卡、美元定存')}
                maxLength={120}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            {!compact && (
              <Field label={tx('机构或保管位置')}>
                <input
                  name="institution"
                  value={form.institution}
                  placeholder={tx('可填别名')}
                  onChange={(e) => patch({ institution: e.target.value })}
                />
              </Field>
            )}
            <ManagedSelect
              label={tx('所属账本')}
              options={state.owners}
              required
              value={form.book}
              onChange={selectBook}
              onManage={() => manage('book')}
              action={tx('新增')}
            />
            <ManagedSelect
              label={tx('分类')}
              name="category"
              options={values}
              required
              value={categoryId}
              onChange={(id) => selectCategory(id, state.categoryOptions[id].base)}
              onManage={() => manage('category')}
            />
            {!debt && !!linked.length && (
              <div className="wide linkedSpecials">
                <span>{tx('关联专项')}</span>
                <strong>{linked.map((s) => s.name).join(tx('、'))}</strong>
              </div>
            )}
            <Field label={tx('货币 / 单位')}>
              <Select
                field="unit"
                values={Object.keys(state.currencies).filter(
                  (u) =>
                    (state.units.includes(u) || u === p?.unit) &&
                    (form.category === 'crypto' || !isCoin(state, u)),
                )}
                value={form.unit}
                onChange={(unit) => patch({ unit })}
              />
            </Field>
            {!compact && (
              <div className="field accountRule">
                <div className="ruleSummary" aria-live="polite">
                  {debt ? tx('按') : overridden ? tx('仅此账户按') : tx('默认按')}
                  <strong>{state.ruleNames.category[form.calcRule]}</strong>
                  {!isEnglish() && '计算'}
                </div>
                <RuleHint name={state.ruleDefaults.category[form.calcRule]} />
                {!debt && (
                  <details className="ruleOverride" key={categoryId}>
                    <summary>{tx('只调整这个账户的计算规则')}</summary>
                    <Select
                      name={tx('计算规则')}
                      values={{
                        [defaultRule]: tx('沿用分类默认规则'),
                        ...Object.fromEntries(
                          Object.entries(state.ruleNames.category).filter(
                            ([key]) => key !== '借款' && key !== defaultRule,
                          ),
                        ),
                      }}
                      value={form.calcRule}
                      onChange={(calcRule) => patch({ calcRule })}
                    />
                    <small>
                      {tx('分类默认使用「')}
                      {state.ruleNames.category[defaultRule]}
                      {tx('」，其他账户不受影响。')}
                    </small>
                  </details>
                )}
              </div>
            )}
            {!p && balanceFields}
            {(debt || ['定存', '应收'].includes(form.calcRule)) && (
              <div className="formGrid wide maturityFields">
                <Field label={tx('到期日')}>
                  <input
                    name="due"
                    type="date"
                    value={form.due}
                    onChange={(e) => patch({ due: e.target.value })}
                  />
                </Field>
                {form.calcRule === '定存' && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.renew}
                      onChange={(e) => patch({ renew: e.target.checked })}
                    />
                    {tx('到期续存')}
                  </label>
                )}
                {form.calcRule === '应收' && (
                  <label className="check">
                    <input
                      type="checkbox"
                      name="certain"
                      checked={form.certain}
                      onChange={(e) => patch({ certain: e.target.checked })}
                    />
                    {tx('确认会在到期日收回')}
                  </label>
                )}
              </div>
            )}
            {form.calcRule === '理财' && (
              <Field label={tx('快速赎回天数')} hint={tx('0 天当日可用，最多 90 天，留空待确认')}>
                <input
                  name="redeemDays"
                  inputMode="numeric"
                  value={form.redeemDays}
                  onChange={(e) => patch({ redeemDays: e.target.value })}
                />
              </Field>
            )}
            {store && (
              <>
                {opening && (
                  <small className="wide">{tx('这里只填逐笔登记前的期初数，后续明细在专项内汇总。')}</small>
                )}
                <Field label={opening ? tx('期初投入') : tx('累计投入')}>
                  <input
                    value={form.cost}
                    inputMode="decimal"
                    onChange={(e) => patch({ cost: e.target.value })}
                  />
                </Field>
                <Field label={opening ? tx('期初回收') : tx('累计回收')}>
                  <input
                    inputMode="decimal"
                    placeholder={tx('本金与分红合计')}
                    value={form.recovered}
                    onChange={(e) => patch({ recovered: e.target.value })}
                  />
                </Field>
                <Field label={tx('持股比例 (%)')}>
                  <input
                    value={form.equity}
                    inputMode="decimal"
                    onChange={(e) => patch({ equity: e.target.value })}
                  />
                </Field>
              </>
            )}
            {form.category === 'crypto' && (
              <Field wide label={tx('crypto 账户标识')} hint={tx('法币总值和代币明细只选一种')}>
                <input
                  name="wallet"
                  maxLength={60}
                  value={form.wallet}
                  onChange={(e) => patch({ wallet: e.target.value })}
                  placeholder={tx('如 主钱包，仅填别名')}
                />
              </Field>
            )}
            {form.category === 'crypto' && (
              <Field
                wide
                label={tx('网络或托管位置')}
                hint={
                  ['XUSD', 'XSGD'].includes(form.unit) ? tx('仅限 StraitsX 发行的 {0}', form.unit) : undefined
                }
              >
                <input
                  name="network"
                  value={form.network}
                  onChange={(e) => patch({ network: e.target.value })}
                  placeholder={tx('如 Ethereum 主网，不要填写私钥或地址')}
                />
              </Field>
            )}
            {!compact && (
              <details className="wide optionalAccount" open={expanded || held || needUse}>
                <summary>{tx('补充')}</summary>
                <div className="formGrid">
                  <Field label={tx('地区')}>
                    <Select
                      name={tx('地区')}
                      values={['Onshore', 'Offshore', 'Others']}
                      value={form.region}
                      onChange={(region) => patch({ region })}
                    />
                  </Field>
                  <Field label={tx('国家或地区细分')}>
                    <input
                      name="area"
                      maxLength={40}
                      value={form.area}
                      onChange={(e) => patch({ area: e.target.value })}
                      placeholder={tx('如 中国香港、新加坡')}
                    />
                  </Field>
                  <ManagedSelect
                    label={tx('托管方式')}
                    name="custody"
                    options={optionLabels(state.custodyOptions)}
                    value={form.custody}
                    onChange={(custody) => patch({ custody })}
                    onManage={() => manage('custody')}
                  />
                  {!debt && (
                    <ManagedSelect
                      label={tx('资金限制')}
                      name="use"
                      options={optionLabels(state.useOptions)}
                      value={needUse ? '' : purposeKey}
                      required
                      onChange={(id) => selectPurpose(id, state.useOptions[id].base)}
                      onManage={() => manage('use')}
                      hint={
                        needUse
                          ? undefined
                          : form.use === allocationPurpose
                            ? tx('划拨至{0}', state.owners.edu)
                            : state.ruleDefaults.use[form.use]
                      }
                    />
                  )}
                  {form.book !== 'edu' && !!state.owners.edu && !debt && (
                    <Field label={tx('{0}划拨比例 (%)', state.owners.edu)}>
                      <input
                        inputMode="decimal"
                        disabled={form.use === allocationPurpose}
                        value={form.share}
                        onChange={(e) => patch({ share: e.target.value })}
                      />
                    </Field>
                  )}
                  <Field label={tx('备注')} wide>
                    <input
                      value={form.note}
                      onChange={(e) => patch({ note: e.target.value })}
                      placeholder={tx('如 账户净值已含现金')}
                    />
                  </Field>
                </div>
              </details>
            )}
            {compact && (
              <button type="button" className="link wide" onClick={() => expand(true)}>
                <Plus size={15} /> {tx('更多设置')}
              </button>
            )}
          </div>
          {correction && (
            <label className="check correction">
              <input
                type="checkbox"
                required
                checked={confirmed === correctionKey}
                onChange={(e) => confirm(e.target.checked ? correctionKey : '')}
              />
              <span>
                {tx('确认更正为')} {state.bookNames[form.book]} · {form.unit}
                {tx('（原')} {state.bookNames[p.book]} · {p.unit}
                ）。
                {p.unit !== form.unit ? tx('原数值不换汇，未冻结估值将重算。') : ''}
                {tx('已确认月报不变。')}
              </span>
            </label>
          )}
          {unavailable ? (
            <Note warn>
              {tx('此账户已')}
              {found ? tx('关闭') : tx('删除')}
              {tx('，无法保存。可在关闭窗口前复制已填内容。')}
            </Note>
          ) : conflict ? (
            <div className="editConflict" role="alert" ref={notice} tabIndex={-1}>
              <Note warn>
                <b>{tx('此账户有新修改，已保留你的输入。')}</b>
                {incoming.map((k) => (
                  <p key={k}>
                    {tx(labels[k])} {tx('· 最新值「')}
                    {display(latest, k)}」
                    {edited(k) && (
                      <>
                        {tx('，我的填写「')}
                        {display(form, k)}」
                      </>
                    )}
                  </p>
                ))}
                {balanceChanged && <p>{tx('余额记录有更新，请核对当前全额、核对日和所填金额。')}</p>}
                {incoming.includes('unit') && hasAmount && (
                  <p>{tx('单位已有变化，所填金额不会自动换算。')}</p>
                )}
                {!!overlaps.length && (
                  <p>
                    {tx('双方都修改了')}
                    {overlaps.map((k) => tx(labels[k])).join(tx('、'))}
                    {tx('。请选择保留的值。')}
                  </p>
                )}
                <p>{tx('合并后仍需核对并保存。其他已填内容会保留。')}</p>
                <div className="actions">
                  <button type="button" className="btn" onClick={() => review(false)}>
                    {overlaps.length
                      ? tx('冲突项采用最新值')
                      : incoming.length
                        ? tx('合并最新资料')
                        : tx('继续核对所填余额')}
                  </button>
                  {!!overlaps.length && (
                    <button type="button" className="btn" onClick={() => review(true)}>
                      {tx('冲突项保留我的值')}
                    </button>
                  )}
                </div>
              </Note>
            </div>
          ) : (
            task.alert
          )}
          <Actions
            label={p ? tx('保存修改') : tx('保存账户')}
            cancel={dismiss}
            disabled={
              task.pending ||
              !!unavailable ||
              conflict ||
              (!!p && !changed && !hasAmount) ||
              needUse ||
              (!!correction && confirmed !== correctionKey)
            }
          >
            {!unavailable && conflict && (
              <button type="button" className="link" onClick={() => notice.current?.focus()}>
                {tx('查看新修改')}
              </button>
            )}
          </Actions>
        </form>
      </Dialog>
      {managing === 'book' ? (
        <BookManager create={{ added: selectBook, cancel: () => manage(undefined) }} />
      ) : (
        managing && (
          <Categories
            kind={managing}
            selected={
              managing === 'category' ? categoryId : managing === 'custody' ? form.custody : purposeKey
            }
            direction={managing === 'category' && p ? (debt ? 'debt' : 'asset') : undefined}
            close={() => manage(undefined)}
            applied={(key, base) => {
              if (managing === 'category') selectCategory(key, base)
              else if (managing === 'custody') patch({ custody: key })
              else selectPurpose(key, base)
            }}
          />
        )
      )}
    </>
  )
}

function ManagedSelect({
  name,
  label,
  options,
  value,
  onChange,
  onManage,
  required = false,
  action = tx('管理'),
  hint,
}: {
  name?: AccountFocus
  label: string
  options: Record<string, string>
  action?: string
  value: string
  onChange: (id: string) => void
  onManage: () => void
  required?: boolean
  hint?: string
}) {
  const id = useId()
  return (
    <div className="field">
      <span className="optionFieldHead">
        <label htmlFor={id}>{label}</label>
        <button
          type="button"
          className="link"
          aria-label={tx('{0}{1}', action, label === tx('所属账本') ? tx('账本') : label)}
          onClick={onManage}
        >
          {action}
        </button>
      </span>
      <select
        name={name}
        id={id}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {(!required || !value) && (
          <option disabled={required} value="">
            {required ? tx('请选择{0}', label) : tx('未填')}
          </option>
        )}
        {Object.entries(options).map(([key, item]) => (
          <option key={key} value={key}>
            {item}
          </option>
        ))}
      </select>
      {hint && <RuleHint name={hint} />}
    </div>
  )
}
