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
              p.closed && '已关闭',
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
  const title = titles[kind]
  const adding = newForSpecial !== undefined
  const allowed = (base: string) => !direction || (direction === 'debt') === debts.includes(base)
  const withRule = kind !== 'custody'
  const rules = withRule
    ? Object.fromEntries(Object.entries(state.ruleNames[kind]).filter(([id]) => allowed(id)))
    : {}
  const [editingRule, editRule] = useState(false)
  const [alias, setAlias] = useState('')
  const ruleTask = useTask()
  const [key, select] = useState(options[selected] ? selected : '')
  const [name, rename] = useState(options[key]?.name || '')
  const initialBase = direction === 'debt' ? '借款' : defaultBase
  const [base, choose] = useState(options[key]?.base || initialBase)
  const [deleting, ask] = useState(false)
  const [showAccounts, expand] = useState(false)
  const [target, move] = useState('')
  const [targetName, setTargetName] = useState('')
  const rule = kind === 'category' ? state.categoryRules[base] : base
  const original = withRule ? state.ruleDefaults[kind][rule] : ''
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
    rename(options[id]?.name || '')
    choose(options[id]?.base || initialBase)
  }
  const method = kind === 'category' ? entryMethod(base, rule) : undefined
  const canApply = kind === 'category' && !!applied && !adding && key !== selected
  const unchanged = !linksChanged && name.trim() === options[key]?.name
  const renameRule = withRule && !adding && (
    <button
      type="button"
      className="link"
      aria-label="修改规则名称"
      onClick={() => {
        ruleTask.fail('')
        setAlias(rules[rule])
        editRule(true)
      }}
    >
      {kind === 'category' ? '修改规则名称' : '改名'}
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
        name,
        base,
        remove,
        count,
        target,
        targetName,
        ...(adding ? { rev: newForSpecial } : {}),
        ...(linksChanged && !remove ? { specials: selectedIds } : {}),
      },
      remove ? (count ? '已转移 ' + count + ' 个账户并删除' + title : title + '已删除') : title + '已保存',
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
      <Dialog title={'删除' + title} close={cancelDelete}>
        <form onSubmit={task.submit(() => save(true))}>
          <div className="stack compact">
            <Note warn>
              删除「{options[key]?.name}」后无法撤销。
              {count ? '涉及 ' + count + ' 个账户，余额和已确认月报不变。' : '没有关联账户。'}
            </Note>
            {kind === 'category' && !!linked.length && (
              <small>
                相关专项「{linked.map((r) => r.name).join('、')}」
                {count ? '将改为汇总接收分类下的所有账户。' : '将移除此分类。'}
              </small>
            )}
            {count > 0 && (
              <>
                <details>
                  <summary>查看关联账户 · {count}</summary>
                  <RelatedAccounts accounts={affected} />
                </details>
                <Field label={'接收' + title} hint={withRule ? '仅限「' + rules[rule] + '」规则' : undefined}>
                  <Select
                    name={'接收' + title}
                    value={target}
                    values={{
                      '': '请选择',
                      ...Object.fromEntries(compatible.map(([id, item]) => [id, item.name])),
                      new: '＋ 新建接收' + title,
                      ...(withRule ? {} : { clear: '改为未填' }),
                    }}
                    onChange={move}
                  />
                </Field>
                {target === 'new' && (
                  <Field label={'新' + title + '名称'}>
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
            label={count ? (target === 'clear' ? '清空并删除' : '转移并删除') : '确认删除'}
            disabled={task.pending || (!!count && (!target || (target === 'new' && !targetName.trim())))}
            cancel={cancelDelete}
          />
        </form>
      </Dialog>
    )
  return (
    <>
      <Dialog title={adding ? '新增分类' : '管理' + title} close={dismiss}>
        <form className="optionEditor" onSubmit={task.submit(() => save())}>
          {switchTab && <Tabs items={titles} value={kind} onChange={(v) => switchTab(v as OptionKind)} />}
          <div className="formGrid">
            {!adding && (
              <div className="field wide">
                <span className="optionFieldHead">
                  <label htmlFor={nameId + '-select'}>选择{title}</label>
                  {key &&
                    (count ? (
                      <button
                        type="button"
                        className="link"
                        aria-expanded={showAccounts}
                        onClick={() => expand(!showAccounts)}
                      >
                        {count} 个关联账户 <ChevronDown aria-hidden />
                      </button>
                    ) : (
                      <small>暂无关联账户</small>
                    ))}
                </span>
                <select id={nameId + '-select'} value={key} onChange={(e) => selectItem(e.target.value)}>
                  <option value="">＋ 新增{title}</option>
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
                <label htmlFor={nameId}>{title}名称</label>
                {builtin && (
                  <button
                    type="button"
                    className="link"
                    disabled={name === key || task.pending}
                    onClick={() => rename(key)}
                  >
                    <RotateCcw size={13} />
                    使用原名
                  </button>
                )}
              </span>
              <input
                id={nameId}
                required
                maxLength={16}
                value={name}
                placeholder={example}
                onChange={(e) => rename(e.target.value)}
              />
            </div>
            {kind === 'use' && (
              <div className="field">
                <span className="optionFieldHead">支配规则{renameRule}</span>
                <Select name="支配规则" disabled={!!key} values={rules} value={rule} onChange={choose} />
                <RuleHint name={original} />
              </div>
            )}
            {method && (
              <>
                {!key && direction !== 'debt' && (
                  <div className="field wide">
                    <label htmlFor={nameId + '-method'}>这一类账户通常填什么？</label>
                    <select id={nameId + '-method'} value={base} onChange={(e) => choose(e.target.value)}>
                      {Object.entries(methodGroups).map(([group, ids]) => {
                        const choices = ids.filter(allowed)
                        return choices.length ? (
                          <optgroup key={group} label={group}>
                            {choices.map((id) => (
                              <option key={id} value={id}>
                                {methods[id].question}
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
                      {key || direction === 'debt' ? method.question + ' · ' : '自动使用「'}
                      <span className="methodRule">{rules[rule]}</span>
                      {!key && direction !== 'debt' && '」'}
                    </strong>
                    {renameRule}
                  </span>
                  <p>{method.detail}</p>
                  <RuleHint name={original} />
                </div>
                {key && (
                  <div className="wide methodChange">
                    <small>
                      改名会保留原来的记录方式。
                      {!debts.includes(base) && '个别账户可在编辑时单独调整计算规则。'}
                    </small>
                    <button type="button" className="link" onClick={() => selectItem('')}>
                      另建分类
                    </button>
                  </div>
                )}
              </>
            )}
            {canLink && (
              <div className="wide optionLinks">
                <div className="row spaced wrap">
                  <h3>关联专项</h3>
                  <small>按分类跨账本汇总</small>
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
            label={canApply ? (key ? '确认并使用' : '创建并使用') : (key ? '保存' : '添加') + title}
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
                删除{title}
              </button>
            )}
          </Actions>
        </form>
      </Dialog>
      {editingRule && (
        <Dialog
          title={kind === 'use' ? '修改支配规则名称' : '修改计算规则名称'}
          close={() => editRule(false)}
        >
          <form
            className="stack compact"
            onSubmit={ruleTask.submit(async () => {
              await mutate('rename_rule', { kind, base: rule, name: alias }, '规则名称已更新')
              editRule(false)
            })}
          >
            <div className="field">
              <span className="optionFieldHead">
                <label htmlFor={nameId + '-rule'}>规则名称</label>
                <button
                  className="link"
                  type="button"
                  disabled={alias === original}
                  onClick={() => setAlias(original)}
                >
                  使用原名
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
              <small>沿用「{original}」算法。</small>
            </div>
            {ruleTask.alert}
            <Actions
              label="保存规则名称"
              cancel={() => editRule(false)}
              disabled={!alias.trim() || alias.trim() === rules[rule] || ruleTask.pending}
            />
          </form>
        </Dialog>
      )}
    </>
  )
}
