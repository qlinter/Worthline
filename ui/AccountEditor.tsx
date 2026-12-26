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
  const isCardDefault = (key?: string) => key === '球星卡' && state.categoryOptions[key]?.name === '球星卡'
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
    if (typeof item === 'boolean') return item ? '是' : '否'
    if (!item) return '未填'
    if (key === 'category') return state.categoryOptions[item]?.name || row.category
    if (key === 'use') return state.useOptions[item]?.name || row.use
    if (key === 'custody') return state.custodyOptions[item]?.name || '已删除'
    if (key === 'book') return state.bookNames[item] || '已删除'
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
  if (id && !p)
    return (
      <Dialog title="账户已删除">
        <p>该账户已从列表删除。</p>
      </Dialog>
    )
  if (!p && !initial)
    return (
      <Dialog title="添加账户">
        <Note>{category ? '请先新建支持「' + category + '」的分类。' : '请先新建分类。'}</Note>
        <div className="actions">
          <button className="btn primary" onClick={() => open({ type: 'categories' })}>
            管理分类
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
      unit: isCoin(form.unit) && next !== 'crypto' ? 'CNY' : form.unit,
    })
  }
  const defaultRule = state.categoryRules[form.category]
  const method = entryMethod(form.category, defaultRule)
  const overridden = form.calcRule !== defaultRule
  const balanceFields = (
    <>
      <Field label={isCoin(form.unit) ? '代币数量' : method.amount}>
        <input
          inputMode="decimal"
          ref={amountInput}
          autoFocus={compact}
          required={!p || !!form.basis.trim()}
          value={form.value}
          placeholder={p ? '留空不改' : '请输入数字，允许 0'}
          onChange={(e) => patch({ value: e.target.value })}
        />
      </Field>
      <Field label="余额核对日">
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
          <Note warn>补录不影响后续实数和已确认报表。</Note>
        </div>
      )}
      {(store || (p && (hasAmount || form.basis))) && (
        <Field wide label={store ? '本次估值依据' : '本次说明（选填）'}>
          <input
            maxLength={500}
            value={form.basis}
            onChange={(e) => patch({ basis: e.target.value })}
            placeholder={
              store ? '如 按成本暂估、当季权益估值' : cards ? '如 Card Vault 月末总值' : '如 月末对账单'
            }
          />
        </Field>
      )}
    </>
  )
  return (
    <>
      <Dialog
        title={p ? '编辑与核对' : '添加账户'}
        close={dismiss}
        desc={
          held
            ? '请填账户全额，' + state.bookNames.edu + '按比例分配。'
            : debt
              ? '未偿余额填正数，还清填 0。'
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
                earlier ? '已补录历史余额' : '账户已更新',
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
              p ? '账户已更新' : '已添加 ' + form.name,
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
              <span>当前全额 · {line.checked}</span>
              <b>
                <UnitAmount value={line.base} unit={p.unit} />
              </b>
            </div>
          )}
          <div className="formGrid">
            {p && balanceFields}
            <Field label="账户名称">
              <input
                autoFocus={!p && !compact}
                required
                placeholder={cards ? '如 Card Vault' : '如 工资卡、美元定存'}
                maxLength={120}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            {!compact && (
              <Field label="机构或保管位置">
                <input
                  name="institution"
                  value={form.institution}
                  placeholder="可填别名"
                  onChange={(e) => patch({ institution: e.target.value })}
                />
              </Field>
            )}
            <ManagedSelect
              label="所属账本"
              options={state.owners}
              required
              value={form.book}
              onChange={selectBook}
              onManage={() => manage('book')}
              action="新增"
            />
            <ManagedSelect
              label="分类"
              name="category"
              options={values}
              required
              value={categoryId}
              onChange={(id) => selectCategory(id, state.categoryOptions[id].base)}
              onManage={() => manage('category')}
            />
            {!debt && !!linked.length && (
              <div className="wide linkedSpecials">
                <span>关联专项</span>
                <strong>{linked.map((s) => s.name).join('、')}</strong>
              </div>
            )}
            <Field label="货币 / 单位">
              <Select
                field="unit"
                values={form.category === 'crypto' ? state.units : state.units.filter((u) => !isCoin(u))}
                value={form.unit}
                onChange={(unit) => patch({ unit })}
              />
            </Field>
            {!compact && (
              <div className="field accountRule">
                <div className="ruleSummary" aria-live="polite">
                  {debt ? '按' : overridden ? '仅此账户按' : '默认按'}
                  <strong>{state.ruleNames.category[form.calcRule]}</strong>计算
                </div>
                <RuleHint name={state.ruleDefaults.category[form.calcRule]} />
                {!debt && (
                  <details className="ruleOverride" key={categoryId}>
                    <summary>只调整这个账户的计算规则</summary>
                    <Select
                      name="计算规则"
                      values={{
                        [defaultRule]: '沿用分类默认规则',
                        ...Object.fromEntries(
                          Object.entries(state.ruleNames.category).filter(
                            ([key]) => key !== '借款' && key !== defaultRule,
                          ),
                        ),
                      }}
                      value={form.calcRule}
                      onChange={(calcRule) => patch({ calcRule })}
                    />
                    <small>分类默认使用「{state.ruleNames.category[defaultRule]}」，其他账户不受影响。</small>
                  </details>
                )}
              </div>
            )}
            {!p && balanceFields}
            {(debt || ['定存', '应收'].includes(form.calcRule)) && (
              <div className="formGrid wide maturityFields">
                <Field label="到期日">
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
                    到期续存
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
                    确认会在到期日收回
                  </label>
                )}
              </div>
            )}
            {form.calcRule === '理财' && (
              <Field label="快速赎回天数" hint="0 天当日可用，最多 90 天，留空待确认">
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
                  <small className="wide">这里只填逐笔登记前的期初数，后续明细在专项内汇总。</small>
                )}
                <Field label={opening ? '期初投入' : '累计投入'}>
                  <input
                    value={form.cost}
                    inputMode="decimal"
                    onChange={(e) => patch({ cost: e.target.value })}
                  />
                </Field>
                <Field label={opening ? '期初回收' : '累计回收'}>
                  <input
                    inputMode="decimal"
                    placeholder="本金与分红合计"
                    value={form.recovered}
                    onChange={(e) => patch({ recovered: e.target.value })}
                  />
                </Field>
                <Field label="持股比例 (%)">
                  <input
                    value={form.equity}
                    inputMode="decimal"
                    onChange={(e) => patch({ equity: e.target.value })}
                  />
                </Field>
              </>
            )}
            {form.category === 'crypto' && (
              <Field wide label="crypto 账户标识" hint="法币总值和代币明细只选一种">
                <input
                  name="wallet"
                  maxLength={60}
                  value={form.wallet}
                  onChange={(e) => patch({ wallet: e.target.value })}
                  placeholder="如 主钱包，仅填别名"
                />
              </Field>
            )}
            {form.category === 'crypto' && (
              <Field
                wide
                label="网络或托管位置"
                hint={['XUSD', 'XSGD'].includes(form.unit) ? '仅限 StraitsX 发行的 ' + form.unit : undefined}
              >
                <input
                  name="network"
                  value={form.network}
                  onChange={(e) => patch({ network: e.target.value })}
                  placeholder="如 Ethereum 主网，不要填写私钥或地址"
                />
              </Field>
            )}
            {!compact && (
              <details className="wide optionalAccount" open={expanded || held || needUse}>
                <summary>补充</summary>
                <div className="formGrid">
                  <Field label="地区">
                    <Select
                      name="地区"
                      values={['Onshore', 'Offshore', 'Others']}
                      value={form.region}
                      onChange={(region) => patch({ region })}
                    />
                  </Field>
                  <Field label="国家或地区细分">
                    <input
                      name="area"
                      maxLength={40}
                      value={form.area}
                      onChange={(e) => patch({ area: e.target.value })}
                      placeholder="如 中国香港、新加坡"
                    />
                  </Field>
                  <ManagedSelect
                    label="托管方式"
                    name="custody"
                    options={optionLabels(state.custodyOptions)}
                    value={form.custody}
                    onChange={(custody) => patch({ custody })}
                    onManage={() => manage('custody')}
                  />
                  {!debt && (
                    <ManagedSelect
                      label="资金限制"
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
                            ? '划拨至' + state.owners.edu
                            : state.ruleDefaults.use[form.use]
                      }
                    />
                  )}
                  {form.book !== 'edu' && !!state.owners.edu && !debt && (
                    <Field label={state.owners.edu + '划拨比例 (%)'}>
                      <input
                        inputMode="decimal"
                        disabled={form.use === allocationPurpose}
                        value={form.share}
                        onChange={(e) => patch({ share: e.target.value })}
                      />
                    </Field>
                  )}
                  <Field label="备注" wide>
                    <input
                      value={form.note}
                      onChange={(e) => patch({ note: e.target.value })}
                      placeholder="如 账户净值已含现金"
                    />
                  </Field>
                </div>
              </details>
            )}
            {compact && (
              <button type="button" className="link wide" onClick={() => expand(true)}>
                <Plus size={15} /> 更多设置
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
                确认更正为 {state.bookNames[form.book]} · {form.unit}（原 {state.bookNames[p.book]} · {p.unit}
                ）。
                {p.unit !== form.unit ? '原数值不换汇，未冻结估值将重算。' : ''}已确认月报不变。
              </span>
            </label>
          )}
          {unavailable ? (
            <Note warn>此账户已{found ? '关闭' : '删除'}，无法保存。可在关闭窗口前复制已填内容。</Note>
          ) : conflict ? (
            <div className="editConflict" role="alert" ref={notice} tabIndex={-1}>
              <Note warn>
                <b>此账户有新修改，已保留你的输入。</b>
                {incoming.map((k) => (
                  <p key={k}>
                    {labels[k]} · 最新值「{display(latest, k)}」
                    {edited(k) && <>，我的填写「{display(form, k)}」</>}
                  </p>
                ))}
                {balanceChanged && <p>余额记录有更新，请核对当前全额、核对日和所填金额。</p>}
                {incoming.includes('unit') && hasAmount && <p>单位已有变化，所填金额不会自动换算。</p>}
                {!!overlaps.length && (
                  <p>双方都修改了{overlaps.map((k) => labels[k]).join('、')}。请选择保留的值。</p>
                )}
                <p>合并后仍需核对并保存。其他已填内容会保留。</p>
                <div className="actions">
                  <button type="button" className="btn" onClick={() => review(false)}>
                    {overlaps.length
                      ? '冲突项采用最新值'
                      : incoming.length
                        ? '合并最新资料'
                        : '继续核对所填余额'}
                  </button>
                  {!!overlaps.length && (
                    <button type="button" className="btn" onClick={() => review(true)}>
                      冲突项保留我的值
                    </button>
                  )}
                </div>
              </Note>
            </div>
          ) : (
            task.alert
          )}
          <Actions
            label={p ? '保存修改' : '保存账户'}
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
                查看新修改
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
  action = '管理',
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
          aria-label={action + (label === '所属账本' ? '账本' : label)}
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
            {required ? '请选择' + label : '未填'}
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
