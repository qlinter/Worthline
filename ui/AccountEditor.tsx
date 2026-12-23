import { RuleHint } from './Help'
import { useId, useState, useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { BookManager } from './BookManager'
import { Categories, type OptionKind } from './AccountOptions'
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
  scopes,
  useTask,
} from './shared'
import { optionLabels, preferredOption, purposeFields } from './accountFields'
import type { Scope, Line } from './types'

export function EditAccount({ id, category, fallback }: { id?: string; category?: string; fallback?: Line }) {
  const { state, scope, open, mutate, setScope } = useBook()
  const p = state.positions.find((p) => p.id === id)
  const line = state.current.lines.find((l) => l.id === id) || fallback
  const task = useTask()
  const preferred = category || '活期'
  const [managing, manage] = useState<OptionKind | 'book'>()
  const freeKey = preferredOption(state.useOptions, '自由') || ''
  const defaultUse = { use: freeKey ? '自由' : '', useKey: freeKey === '自由' ? '' : freeKey }
  const initial =
    preferredOption(state.categoryOptions, preferred) ||
    (!category ? Object.keys(state.categoryOptions)[0] : undefined)
  const coinKey = preferredOption(state.categoryOptions, 'crypto')
  const initialRule =
    p?.calcRule ||
    state.categoryRules[p?.category || (initial ? state.categoryOptions[initial].base : preferred)]
  const [form, set] = useState({
    name:
      p?.name ||
      (category === '球星卡' && state.categoryOptions[category]?.name === '球星卡' ? 'Card Vault' : ''),
    institution: p?.institution || '',
    area: p?.area || '',
    custody: p?.custody || '',
    wallet: p?.wallet || '',
    redeemDays: p?.redeemDays || p?.redeemConfirmed ? String(p.redeemDays) : '',
    calcRule: initialRule,
    dividends: p?.dividends || '',
    capitalBack: p?.capitalBack || '',
    dividendOn: p?.dividendOn || '',
    categoryKey: p ? p.categoryKey || '' : initial && !state.categories.includes(initial) ? initial : '',
    category: p?.category || (initial ? state.categoryOptions[initial].base : preferred),
    book: p?.book || (scope === 'family' ? state.members[0] || Object.keys(state.owners)[0] : scope),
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
  })
  const amountInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (id) amountInput.current?.focus({ preventScroll: true })
  }, [id])
  const [original] = useState(form)
  const changed = (Object.keys(form) as (keyof typeof form)[]).some(
    (k) => !['on', 'value', 'basis'].includes(k) && form[k] !== original[k],
  )
  const hasAmount = !!form.value.trim()
  const earlier = hasAmount && line && form.on < line.checked
  const patch = (v: Partial<typeof form>) => set((f) => ({ ...f, ...v }))
  const categoryId = form.categoryKey || form.category
  const linked = state.specialLinks.filter((s) => s.categories.includes(categoryId))
  const debt = debts.includes(form.category),
    store = linked.some((s) => s.kind === 'returns'),
    cards =
      (form.categoryKey || form.category) === '球星卡' && state.categoryOptions['球星卡']?.name === '球星卡'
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

  const held = scope === 'edu' && form.book !== 'edu' && Number(form.share) > 0
  const opening = !!p && state.withReturns.includes(p.id)
  const [expanded, expand] = useState(false)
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
          : book !== 'edu' && form.use === scopes.edu
            ? '100'
            : '0',
    })
  }
  function selectCategory(id: string, next: string) {
    patch({
      categoryKey: id === next ? '' : id,
      category: next,
      calcRule: ruleForCategory(next),
      ...(!p && !form.name && id === '球星卡' && state.categoryOptions[id]?.name === '球星卡'
        ? { name: 'Card Vault' }
        : {}),
      ...(!p && cards && id !== '球星卡' && form.name === 'Card Vault' ? { name: '' } : {}),
      ...(debts.includes(next) ? { share: '0', use: '自由', useKey: '' } : debt ? defaultUse : {}),
      unit: isCoin(form.unit) && next !== 'crypto' ? 'CNY' : form.unit,
    })
  }
  const balanceFields = (
    <>
      <Field
        label={
          isCoin(form.unit)
            ? '代币数量'
            : debt
              ? '未偿余额'
              : cards
                ? '账户总估值'
                : store
                  ? '本人持有价值'
                  : '原币余额 / 净值'
        }
      >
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
            if (
              (!p || p.book !== form.book) &&
              (scope === 'family' ? !state.members.includes(form.book) : scope !== form.book) &&
              !held
            )
              setScope(form.book as Scope)
            open(null)
          })}
        >
          {p && line && (
            <div className="pair currentBalance">
              <span>当前全额 · {line.checked}</span>
              <b>
                <UnitAmount value={line.base} unit={line.unit} />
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
                values={
                  !coinKey || cards || (p && debt) ? state.units.filter((u) => !isCoin(u)) : state.units
                }
                value={form.unit}
                onChange={(unit) =>
                  patch({
                    unit,
                    ...(isCoin(unit) && form.category !== 'crypto'
                      ? {
                          category: 'crypto',
                          calcRule: ruleForCategory('crypto'),
                          categoryKey: coinKey === 'crypto' ? '' : coinKey || '',
                          ...(debt ? defaultUse : {}),
                        }
                      : {}),
                  })
                }
              />
            </Field>
            {!compact && (
              <div className="field">
                <span>计算规则</span>
                {debt ? (
                  <output aria-label="计算规则" className="debtRule">
                    {state.ruleNames.category['借款']}
                  </output>
                ) : (
                  <Select
                    name="计算规则"
                    values={Object.fromEntries(
                      Object.entries(state.ruleNames.category).filter(([key]) => key !== '借款'),
                    )}
                    value={form.calcRule}
                    onChange={(calcRule) => patch({ calcRule })}
                  />
                )}
                <RuleHint name={state.ruleDefaults.category[form.calcRule]} />
              </div>
            )}
            {!p && balanceFields}
            {(debt || ['定存', '应收'].includes(form.calcRule)) && (
              <div className="formGrid wide maturityFields">
                <Field label="到期日">
                  <input type="date" value={form.due} onChange={(e) => patch({ due: e.target.value })} />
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
                <Field label={opening ? '期初已收分红' : '累计已收分红'}>
                  <input
                    inputMode="decimal"
                    value={form.dividends}
                    onChange={(e) => patch({ dividends: e.target.value })}
                  />
                </Field>
                <Field label="最近分红日期">
                  <input
                    type="date"
                    max={state.today}
                    value={form.dividendOn}
                    onChange={(e) => patch({ dividendOn: e.target.value })}
                  />
                </Field>
                <Field label={opening ? '期初已收回本金' : '累计已收回本金'}>
                  <input
                    inputMode="decimal"
                    value={form.capitalBack}
                    onChange={(e) => patch({ capitalBack: e.target.value })}
                  />
                </Field>
              </>
            )}
            {store && (
              <Field label={opening ? '期初累计投入' : '累计投入'}>
                <input
                  value={form.cost}
                  inputMode="decimal"
                  onChange={(e) => patch({ cost: e.target.value })}
                />
              </Field>
            )}
            {store && (
              <Field label="持股比例 (%)">
                <input
                  value={form.equity}
                  inputMode="decimal"
                  onChange={(e) => patch({ equity: e.target.value })}
                />
              </Field>
            )}
            {form.category === 'crypto' && (
              <Field wide label="crypto 账户标识" hint="法币总值和代币明细只选一种">
                <input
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
                      maxLength={40}
                      value={form.area}
                      onChange={(e) => patch({ area: e.target.value })}
                      placeholder="如 中国香港、新加坡"
                    />
                  </Field>
                  <ManagedSelect
                    label="托管方式"
                    options={optionLabels(state.custodyOptions)}
                    value={form.custody}
                    onChange={(custody) => patch({ custody })}
                    onManage={() => manage('custody')}
                  />
                  {!debt && (
                    <ManagedSelect
                      label="资金用途"
                      options={optionLabels(state.useOptions)}
                      value={needUse ? '' : purposeKey}
                      required
                      onChange={(id) => selectPurpose(id, state.useOptions[id].base)}
                      onManage={() => manage('use')}
                      hint={
                        needUse
                          ? undefined
                          : form.use === scopes.edu
                            ? '划拨至' + state.owners.edu
                            : state.ruleDefaults.use[form.use]
                      }
                    />
                  )}
                  {form.book !== 'edu' && !!state.owners.edu && !debt && (
                    <Field label={state.owners.edu + '划拨比例 (%)'}>
                      <input
                        inputMode="decimal"
                        disabled={form.use === scopes.edu}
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
          {task.alert}
          <Actions
            label={p ? '保存修改' : '保存账户'}
            disabled={
              task.pending ||
              (!!p && !changed && !hasAmount) ||
              needUse ||
              (!!correction && confirmed !== correctionKey)
            }
          />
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
            categoryType={managing === 'category' && p ? (debt ? 'debt' : 'asset') : undefined}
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
  label,
  options,
  value,
  onChange,
  onManage,
  required = false,
  action = '管理',
  hint,
}: {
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
      <select id={id} required={required} value={value} onChange={(e) => onChange(e.target.value)}>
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
