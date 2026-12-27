import { countLabel, tx } from './i18n'
import { RuleHint } from './Help'
import { categoryKey, linkedSpecials } from './accountFields'
import { entryMethod, methodGroups, methods } from './categoryMethods'
import { useId, useState } from 'react'
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react'
import { Actions, debts, Dialog, Field, Note, Select, Tabs, useBook, useTask } from './shared'
import type { Position } from './types'

const titles = { category: '分类', custody: '托管方式', use: '资金限制' }
export type OptionKind = keyof typeof titles
type Props = {
  kind?: OptionKind
  selected?: string
  close?: () => void
  applied?: (id: string, base: string, rev: number) => void
  direction?: 'asset' | 'debt'
  newForSpecial?: number
}

function selectedKey(p: Position, kind: OptionKind) {
  if (kind === 'custody') return p.custody || ''
  if (kind === 'use') {
    if (debts.includes(p.category) && !p.useKey && p.use === '自由') return ''
    return p.useKey || p.use
  }
  return categoryKey(p)
}

export function RelatedAccounts({ accounts }: { accounts: Position[] }) {
  const { state } = useBook()
  return (
    <div className="scrollList relatedAccounts">
      {accounts.map((p) => (
        <div key={p.id} className="pair">
          <span>{p.name}</span>
          <small>
            {[
              state.bookNames[p.book],
              state.categoryOptions[categoryKey(p)]?.name,
              p.unit,
              p.closed && tx('已关闭'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
      ))}
    </div>
  )
}

export function Categories(props: Props) {
  const [tab, change] = useState<OptionKind>(props.kind || 'category')
  return <OptionEditor {...props} key={tab} kind={tab} switchTab={props.kind ? undefined : change} />
}

function OptionEditor({
  kind,
  selected = '',
  close,
  applied,
  switchTab,
  direction,
  newForSpecial,
}: Props & { kind: OptionKind; switchTab?: (kind: OptionKind) => void }) {
  const { state, mutate, open } = useBook()
  const [options, builtins, example, defaultBase] = {
    category: [state.categoryOptions, state.categories, '如 海外储蓄', '其他资产'],
    use: [state.useOptions, state.uses, '如 旅行备用金', '自由'],
    custody: [state.custodyOptions, state.custodies, '如 信托公司', ''],
  }[kind] as [typeof state.categoryOptions, string[], string, string]
  const title = tx(titles[kind])
  const adding = newForSpecial !== undefined
  const allowed = (base: string) => !direction || (direction === 'debt') === debts.includes(base)
  const withRule = kind !== 'custody'
  const rules = withRule
    ? Object.fromEntries(Object.entries(state.ruleNames[kind]).filter(([id]) => allowed(id)))
    : {}
  const [editingRule, editRule] = useState(false)
  const [aliasDraft, setAlias] = useState<string>()
  const ruleTask = useTask()
  const [key, select] = useState(options[selected] ? selected : '')
  const [nameDraft, rename] = useState<string>()
  const name = nameDraft ?? options[key]?.name ?? ''
  const initialBase = direction === 'debt' ? '借款' : defaultBase
  const [base, choose] = useState(options[key]?.base || initialBase)
  const [deleting, ask] = useState(false)
  const [showAccounts, expand] = useState(false)
  const [target, move] = useState('')
  const [targetName, setTargetName] = useState('')
  const rule = kind === 'category' ? state.categoryRules[base] : base
  const original = withRule ? state.ruleDefaults[kind][rule] : ''
  const alias = aliasDraft ?? rules[rule] ?? ''
  const task = useTask()
  const nameId = useId()
  const builtin = builtins.includes(key)

  const affected = key ? state.positions.filter((p) => selectedKey(p, kind) === key) : []
  const count = affected.length
  const availableSections = state.specialLinks.filter((s) => s.kind !== 'crypto')
  const canLink = kind === 'category' && !adding && !debts.includes(base) && !!availableSections.length
  const linked = linkedSpecials(state, key)
  const [selection, setSelection] = useState<string[]>()
  const selectedIds = selection ?? linked.map((r) => r.id)
  const linksChanged =
    canLink && (linked.length !== selectedIds.length || linked.some((row) => !selectedIds.includes(row.id)))
  const compatible = Object.entries(options).filter(
    ([id, opt]) =>
      id !== key &&
      (!withRule ||
        opt.base === base ||
        (kind === 'category' && rule !== '其他资产' && state.categoryRules[opt.base] === rule)),
  )
  const dismiss = () => {
    if (!task.pending) {
      if (close) close()
      else open(null)
    }
  }
  function selectItem(id: string) {
    task.fail('')
    select(id)
    expand(false)
    setSelection(undefined)
    rename(undefined)
    choose(options[id]?.base || initialBase)
  }
  const method = kind === 'category' ? entryMethod(base, rule) : undefined
  const canApply = kind === 'category' && !!applied && !adding && key !== selected
  const unchanged = !linksChanged && name.trim() === options[key]?.name
  const renameRule = withRule && !adding && (
    <button
      type="button"
      className="link"
      aria-label={tx('修改规则名称')}
      onClick={() => {
        ruleTask.fail('')
        setAlias(undefined)
        editRule(true)
      }}
    >
      {kind === 'category' ? tx('修改规则名称') : tx('改名')}
    </button>
  )
  async function save(remove = false) {
    if (!remove && canApply && unchanged) {
      applied?.(key, base, state.rev)
      dismiss()
      return
    }
    const result = await mutate(
      kind,
      {
        key,
        name:
          nameDraft === undefined
            ? (options[key]?.originalName ?? name)
            : builtin && name === tx(key)
              ? key
              : name,
        base,
        remove,
        count,
        target,
        targetName,
        ...(adding ? { rev: newForSpecial } : {}),
        ...(linksChanged && !remove ? { specials: selectedIds } : {}),
      },
      remove
        ? count
          ? tx('已转移 {0} 个账户并删除{1}', count, title)
          : tx('{0}已删除', title)
        : tx('{0}已保存', title),
    )
    if (!key || (remove && key === selected)) applied?.(result.id || '', base, result.rev)
    else if (!remove && canApply) applied?.(key, base, result.rev)
    dismiss()
  }
  function cancelDelete() {
    ask(false)
    task.fail('')
  }
  if (deleting)
    return (
      <Dialog title={tx('删除{0}', title)} close={cancelDelete}>
        <form onSubmit={task.submit(() => save(true))}>
          <div className="stack compact">
            <Note warn>
              {tx('删除「{0}」后无法撤销。', options[key]?.name)}
              {count ? tx('涉及 {0} 个账户，余额和已确认月报不变。', count) : tx('没有关联账户。')}
            </Note>
            {kind === 'category' && !!linked.length && (
              <small>
                {tx('相关专项「{0}」', linked.map((r) => r.name).join(tx('、')))}
                {count ? tx('将改为汇总接收分类下的所有账户。') : tx('将移除此分类。')}
              </small>
            )}
            {count > 0 && (
              <>
                <details>
                  <summary>
                    {tx('查看关联账户 ·')} {count}
                  </summary>
                  <RelatedAccounts accounts={affected} />
                </details>
                <Field
                  label={tx('接收{0}', title)}
                  hint={withRule ? tx('仅限「{0}」规则', rules[rule]) : undefined}
                >
                  <Select
                    name={tx('接收{0}', title)}
                    value={target}
                    values={{
                      '': tx('请选择'),
                      ...Object.fromEntries(compatible.map(([id, item]) => [id, item.name])),
                      new: tx('＋ 新建接收{0}', title),
                      ...(withRule ? {} : { clear: tx('改为未填') }),
                    }}
                    onChange={move}
                  />
                </Field>
                {target === 'new' && (
                  <Field label={tx('新{0}名称', title)}>
                    <input
                      required
                      maxLength={16}
                      value={targetName}
                      onChange={(e) => setTargetName(e.target.value)}
                    />
                  </Field>
                )}
              </>
            )}
          </div>
          {task.alert}
          <Actions
            label={count ? (target === 'clear' ? tx('清空并删除') : tx('转移并删除')) : tx('确认删除')}
            disabled={task.pending || (!!count && (!target || (target === 'new' && !targetName.trim())))}
            cancel={cancelDelete}
          />
        </form>
      </Dialog>
    )
  return (
    <>
      <Dialog title={adding ? tx('新增分类') : tx('管理{0}', title)} close={dismiss}>
        <form className="optionEditor" onSubmit={task.submit(() => save())}>
          {switchTab && <Tabs items={titles} value={kind} onChange={(v) => switchTab(v as OptionKind)} />}
          <div className="formGrid">
            {!adding && (
              <div className="field wide">
                <span className="optionFieldHead">
                  <label htmlFor={nameId + '-select'}>{tx('选择{0}', title)}</label>
                  {key &&
                    (count ? (
                      <button
                        type="button"
                        className="link"
                        aria-expanded={showAccounts}
                        onClick={() => expand(!showAccounts)}
                      >
                        {count} {countLabel(count, '个关联账户')} <ChevronDown aria-hidden />
                      </button>
                    ) : (
                      <small>{tx('暂无关联账户')}</small>
                    ))}
                </span>
                <select id={nameId + '-select'} value={key} onChange={(e) => selectItem(e.target.value)}>
                  <option value="">{tx('＋ 新增{0}', title)}</option>
                  {Object.entries(options)
                    .filter(([, item]) => allowed(item.base))
                    .map(([id, item]) => (
                      <option key={id} value={id}>
                        {item.name}
                      </option>
                    ))}
                </select>
                {showAccounts && count > 0 && <RelatedAccounts accounts={affected} />}
              </div>
            )}
            <div className={'field' + (kind === 'use' ? '' : ' wide')}>
              <span className="optionFieldHead">
                <label htmlFor={nameId}>{tx('{0}名称', title)}</label>
                {builtin && (
                  <button
                    type="button"
                    className="link"
                    disabled={
                      name === tx(key) ||
                      (nameDraft === undefined && options[key]?.originalName === key) ||
                      task.pending
                    }
                    onClick={() => rename(tx(key))}
                  >
                    <RotateCcw size={13} />
                    {tx('使用原名')}
                  </button>
                )}
              </span>
              <input
                id={nameId}
                required
                maxLength={16}
                value={name}
                placeholder={tx(example)}
                onChange={(e) => rename(e.target.value)}
              />
            </div>
            {kind === 'use' && (
              <div className="field">
                <span className="optionFieldHead">
                  {tx('支配规则')}
                  {renameRule}
                </span>
                <Select
                  name={tx('支配规则')}
                  disabled={!!key}
                  values={rules}
                  value={rule}
                  onChange={choose}
                />
                <RuleHint name={original} />
              </div>
            )}
            {method && (
              <>
                {!key && direction !== 'debt' && (
                  <div className="field wide">
                    <label htmlFor={nameId + '-method'}>{tx('这一类账户通常填什么？')}</label>
                    <select id={nameId + '-method'} value={base} onChange={(e) => choose(e.target.value)}>
                      {Object.entries(methodGroups).map(([group, ids]) => {
                        const choices = ids.filter(allowed)
                        return choices.length ? (
                          <optgroup key={group} label={tx(group)}>
                            {choices.map((id) => (
                              <option key={id} value={id}>
                                {tx(methods[id].question)}
                              </option>
                            ))}
                          </optgroup>
                        ) : null
                      })}
                    </select>
                  </div>
                )}
                <div className="wide categoryMethod" aria-live="polite">
                  <span className="optionFieldHead">
                    <strong>
                      {key || direction === 'debt' ? method.question + ' · ' : tx('自动使用「')}
                      <span className="methodRule">{rules[rule]}</span>
                      {!key && direction !== 'debt' && tx('」')}
                    </strong>
                    {renameRule}
                  </span>
                  <p>{method.detail}</p>
                  <RuleHint name={original} />
                </div>
                {key && (
                  <div className="wide methodChange">
                    <small>
                      {tx('改名会保留原来的记录方式。')}
                      {!debts.includes(base) && tx('个别账户可在编辑时单独调整计算规则。')}
                    </small>
                    <button type="button" className="link" onClick={() => selectItem('')}>
                      {tx('另建分类')}
                    </button>
                  </div>
                )}
              </>
            )}
            {canLink && (
              <div className="wide optionLinks">
                <div className="row spaced wrap">
                  <h3>{tx('关联专项')}</h3>
                  <small>{tx('按分类跨账本汇总')}</small>
                </div>
                <div className="categoryChoices">
                  {availableSections.map((row) => (
                    <label key={row.id} className="check">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={(e) =>
                          setSelection(
                            e.target.checked
                              ? [...selectedIds, row.id]
                              : selectedIds.filter((id) => id !== row.id),
                          )
                        }
                      />
                      <span>{row.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
          {task.alert}
          <Actions
            label={
              canApply
                ? key
                  ? tx('确认并使用')
                  : tx('创建并使用')
                : key
                  ? tx('保存{0}', title)
                  : tx('添加{0}', title)
            }
            disabled={
              task.pending ||
              !name.trim() ||
              (unchanged && !canApply) ||
              (!!key && options[key]?.base !== base)
            }
            cancel={dismiss}
          >
            {key && !(kind === 'category' && close) && (
              <button
                type="button"
                className="link negative"
                disabled={task.pending}
                onClick={() => {
                  task.fail('')
                  move(compatible.length || !withRule ? '' : 'new')
                  setTargetName('')
                  ask(true)
                }}
              >
                <Trash2 size={15} />
                {tx('删除{0}', title)}
              </button>
            )}
          </Actions>
        </form>
      </Dialog>
      {editingRule && (
        <Dialog
          title={kind === 'use' ? tx('修改支配规则名称') : tx('修改计算规则名称')}
          close={() => editRule(false)}
        >
          <form
            className="stack compact"
            onSubmit={ruleTask.submit(async () => {
              await mutate(
                'rename_rule',
                { kind, base: rule, name: alias === tx(original) ? original : alias },
                tx('规则名称已更新'),
              )
              editRule(false)
            })}
          >
            <div className="field">
              <span className="optionFieldHead">
                <label htmlFor={nameId + '-rule'}>{tx('规则名称')}</label>
                <button
                  className="link"
                  type="button"
                  disabled={alias === tx(original)}
                  onClick={() => setAlias(tx(original))}
                >
                  {tx('使用原名')}
                </button>
              </span>
              <input
                autoFocus
                required
                maxLength={16}
                id={nameId + '-rule'}
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
              />
              <small>
                {tx('沿用「')}
                {tx(original)}
                {tx('」算法。')}
              </small>
            </div>
            {ruleTask.alert}
            <Actions
              label={tx('保存规则名称')}
              cancel={() => editRule(false)}
              disabled={!alias.trim() || alias.trim() === rules[rule] || ruleTask.pending}
            />
          </form>
        </Dialog>
      )}
    </>
  )
}
