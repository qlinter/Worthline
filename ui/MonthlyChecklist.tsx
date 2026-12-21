import { useEffect, useState, type ClipboardEvent } from 'react'
import { MonthComparison } from './MonthComparison'
import { Check, ClipboardCheck, Save } from 'lucide-react'
import { api, errorText } from './api'
import {
  Actions,
  Dialog,
  Empty,
  Loading,
  Note,
  Panel,
  Tag,
  UnitAmount,
  monthEnd,
  previousMonthEnd,
  scopes,
  time,
  useBook,
  useTask,
  useWindowGuard,
} from './shared'

export type Account = {
  id: string
  name: string
  book: 'main' | 'edu'
  category: string
  unit: string
  share: string
  institution: string
  network: string
  base: string
  checked: string
  debt: boolean
  done: boolean
}
type Entries = Record<string, string>
type Packet = {
  on: string
  rev: number
  rows: Account[]
  items: Entries
  saved: string
  conflicts: { name: string; unit: string; value: string }[]
}

function accountLabel(r: Account) {
  return [scopes[r.book], r.category, r.institution, r.network, +r.share > 0 ? '划拨 ' + r.share + '%' : '']
    .filter(Boolean)
    .join(' · ')
}

function endOfMonth(month: string, today: string) {
  return month === today.slice(0, 7) ? today : monthEnd(month)
}

const valid = (v: string) => v === 'keep' || /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)
const same = (a: Entries, b: Entries) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, v]) => b[id] === v)

export function MonthlyChecklist({ on, date }: { on: string; date: (next: string) => void }) {
  const { state, go, mutate, busy, msg } = useBook()
  const { today, checklist } = state

  const [packet, load] = useState<Packet>()
  const [items, set] = useState<Entries>({})
  const [query, search] = useState('')
  const [filter, show] = useState('all')
  const [preview, confirm] = useState(false)
  const [compare, showCompare] = useState(false)
  const [error, fail] = useState('')
  const [refresh, bump] = useState(0)
  const task = useTask()
  const dirty = !!packet && !same(packet.items, items)
  useWindowGuard(dirty)
  const month = on.slice(0, 7)
  const last = endOfMonth(month, today)
  const stale = packet && state.rev !== packet.rev
  const locked = busy || task.pending
  const rows = packet?.rows || []
  const done = rows.filter((r) => r.done).length
  const selected = rows.filter((r) => items[r.id])
  const invalid = selected.filter((r) => !valid(items[r.id]))
  const shown = rows.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'pending' && !r.done) ||
        (filter === 'selected' && items[r.id]) ||
        (filter === 'debt' && r.debt) ||
        filter === r.book) &&
      [r.name, r.category, r.unit, r.institution, r.network]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const untouched = shown.filter((r) => !r.done && !items[r.id])
  const kept = shown.filter((r) => items[r.id] === 'keep')

  useEffect(() => {
    if (packet && !dirty && packet.rev !== state.rev && !locked && !preview) reset(on)
  }, [state.rev, packet, dirty, locked, preview, on])
  useEffect(() => {
    let active = true
    api<Packet>('checklist?on=' + on)
      .then((p) => {
        if (!active) return
        load(p)
        set(p.items)
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
    }
  }, [on, refresh])

  function reset(next: string) {
    load(undefined)
    set({})
    date(next)
    search('')
    show('all')
    fail('')
    task.fail('')
    confirm(false)
    bump((n) => n + 1)
  }
  function switchDate(next: string) {
    if (locked || (dirty && !window.confirm('尚有修改未保存，放弃修改并重新打开清单吗？'))) return
    reset(next)
  }
  function edit(id: string, value: string) {
    const next = { ...items }
    if (value.trim()) next[id] = value.trim()
    else delete next[id]
    set(next)
    task.fail('')
  }
  function paste(e: ClipboardEvent<HTMLInputElement>, index: number) {
    const raw = e.clipboardData.getData('text/plain').replaceAll('\r', '')
    if (!raw.includes('\n') && !raw.includes('\t')) return
    e.preventDefault()
    const values = raw
      .trimEnd()
      .split('\n')
      .map((s) => s.trim())
    if (
      raw.includes('\t') ||
      values.length > shown.length - index ||
      values.some((v) => v && (v === 'keep' || !valid(v)))
    ) {
      task.fail('请按当前显示顺序粘贴单列非负数，行数不能超过剩余账户。')
      return
    }
    const next = { ...items }
    values.forEach((value, i) => {
      if (value) next[shown[index + i].id] = value
    })
    set(next)
    task.fail('')
    msg('已填入 ' + values.filter(Boolean).length + ' 项，空白行已跳过，请核对后保存')
  }
  function save(action: 'checklist' | 'checklist_draft' | 'checklist_discard') {
    if (!packet || locked || stale) return
    if (
      action === 'checklist_discard' &&
      !window.confirm('清除 ' + on + ' 的清单草稿和页面填写内容？已保存的余额不会改变。')
    )
      return
    void task.run(async () => {
      const message =
        action === 'checklist'
          ? '已核对 ' + selected.length + ' 个账户，未填写项保持原值'
          : action === 'checklist_draft'
            ? '已暂存清单，账户余额未变'
            : '已清除清单草稿'
      await mutate(action, { on, items, rev: packet.rev }, message)
      reset(on)
    })
  }

  return (
    <div className="stack monthlyPage">
      <section className="panel stack compact">
        <div className="row wrap spaced">
          <h2>月度资产核对清单</h2>
          <div className="row wrap monthSelect">
            <input
              type="month"
              aria-label="核对月份"
              min="1900-01"
              max={today.slice(0, 7)}
              value={month}
              onChange={(e) => {
                const m = e.target.value
                if (m && e.target.validity.valid) switchDate(endOfMonth(m, today))
              }}
            />
            <select aria-label="核对日" value={on} onChange={(e) => switchDate(e.target.value)}>
              {Array.from({ length: Number(last.slice(-2)) }, (_, i) => (
                <option key={i} value={month + '-' + String(i + 1).padStart(2, '0')}>
                  {i + 1} 日
                </option>
              ))}
            </select>
            <button className="link" onClick={() => switchDate(today)}>
              今天
            </button>
            <button className="link" onClick={() => switchDate(previousMonthEnd(today))}>
              上月末
            </button>
          </div>
        </div>
        <div>
          <div className="row wrap spaced monthStatus">
            <span>截至 {on} · 含个人与教育基金</span>
            {packet && (
              <b className="positive">
                {month === today.slice(0, 7) ? '本月' : month + ' '}已核对 {done} / {rows.length} · 待核{' '}
                {rows.length - done}
              </b>
            )}
          </div>
          <div className="progressBar">
            <i style={{ width: (rows.length ? (done / rows.length) * 100 : 0) + '%' }} />
          </div>
          <p className="small">按原币或数量填账户全额，负债填正数。划拨账户只填一次。</p>
        </div>
        {!!checklist.drafts.length && (
          <div className="row wrap draftList">
            <small>暂存清单</small>
            {checklist.drafts.map((d) => (
              <button className="link" key={d} onClick={() => switchDate(d)}>
                {d}
              </button>
            ))}
          </div>
        )}
      </section>
      {error ? (
        <Note warn>
          {error}{' '}
          <button className="link" onClick={() => switchDate(on)}>
            重试
          </button>
        </Note>
      ) : !packet ? (
        <Loading />
      ) : (
        <Panel
          className="monthAccounts"
          title="全部账户与负债"
          action={
            packet.saved && (
              <button
                className="link dangerText"
                disabled={locked || stale}
                onClick={() => save('checklist_discard')}
              >
                清除草稿
              </button>
            )
          }
        >
          {packet.saved && <small>已读取 {time(packet.saved)} 暂存的清单</small>}
          {!!packet.conflicts.length && (
            <Note warn>
              <div>
                以下账户的参考值或资料已变化，原草稿金额未带入，请重新核对。
                {packet.conflicts.map((r, i) => (
                  <div key={i}>
                    {r.name} · {r.value} {r.unit}
                  </div>
                ))}
              </div>
            </Note>
          )}
          {stale && (
            <Note warn>
              账本已有更新，请重新核对后保存。
              <button className="link" onClick={() => switchDate(on)}>
                重新读取
              </button>
            </Note>
          )}
          {!rows.length ? (
            <Empty
              title="该日没有可核对的账户"
              desc="清单不含已关闭账户和旧版在途款。请选择其他日期或先添加账户。"
              action={
                <button className="btn" onClick={() => go('accounts')}>
                  账户与资产
                </button>
              }
            />
          ) : (
            <>
              <div className="row wrap monthFilters">
                <input
                  aria-label="搜索清单"
                  placeholder="搜索账户、分类、机构或币种"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <select aria-label="筛选清单" value={filter} onChange={(e) => show(e.target.value)}>
                  <option value="all">全部账户</option>
                  <option value="pending">仅待核</option>
                  <option value="selected">本次选择</option>
                  <option value="main">个人</option>
                  <option value="edu">教育基金独立账户</option>
                  <option value="debt">负债</option>
                </select>
                <span className="grow" />
                {!!kept.length && (
                  <button
                    className="link"
                    disabled={locked}
                    onClick={() => {
                      const next = { ...items }
                      kept.forEach((r) => {
                        delete next[r.id]
                      })
                      set(next)
                      task.fail('')
                    }}
                  >
                    取消当前未变项（{kept.length}）
                  </button>
                )}
                <button
                  className="btn smallBtn"
                  disabled={locked || !untouched.length}
                  onClick={() => {
                    const next = { ...items }
                    untouched.forEach((r) => {
                      next[r.id] = 'keep'
                    })
                    set(next)
                    task.fail('')
                  }}
                >
                  其余待核项未变（{untouched.length}）
                </button>
              </div>
              <div className="row wrap spaced monthHints">
                <small>留空跳过，填 0 清零。可粘贴一列，回车换行。批量操作仅限筛选结果。</small>
                <button className="link" aria-expanded={compare} onClick={() => showCompare(!compare)}>
                  {compare ? '收起环比分析' : '查看月度环比'}
                </button>
              </div>
              {compare && packet && !stale && (
                <MonthComparison
                  on={on}
                  rows={rows}
                  shown={shown}
                  items={items}
                  revision={packet.rev}
                  dirty={dirty}
                  invalid={!!invalid.length}
                />
              )}
              <div className="monthRows">
                <div className="monthLine monthHead">
                  <span>账户与归属</span>
                  <span>参考余额 · 上次核对</span>
                  <span>本次实数</span>
                  <span>核对方式</span>
                </div>
                {shown.map((r, i) => {
                  const value = items[r.id]
                  const keep = value === 'keep'
                  return (
                    <div key={r.id} className={'monthLine' + (value ? ' picked' : '')}>
                      <div>
                        <b>{r.name}</b> {r.debt && <Tag kind="warn">负债</Tag>}
                        <small>{accountLabel(r)}</small>
                      </div>
                      <div className="monthBase">
                        <UnitAmount value={r.base} unit={r.unit} />
                        <small className={r.done ? 'positive' : ''}>
                          {r.checked} · {r.done ? '已核对' : '待核'}
                        </small>
                      </div>
                      <div className="monthValue">
                        <input
                          aria-label={r.name + ' 清单实数'}
                          inputMode="decimal"
                          disabled={locked}
                          aria-invalid={!!value && !valid(value)}
                          placeholder={r.debt ? '未偿余额' : '余额或数量'}
                          value={keep ? r.base : value || ''}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => edit(r.id, e.target.value === 'keep' ? '' : e.target.value)}
                          onPaste={(e) => paste(e, i)}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                            e.preventDefault()
                            const inputs = e.currentTarget.closest('.monthRows')?.querySelectorAll('input')
                            const next = inputs?.[i + (e.shiftKey ? -1 : 1)]
                            next?.focus()
                            next?.scrollIntoView({ block: 'nearest' })
                          }}
                        />
                        <small>{r.unit}</small>
                      </div>
                      <button
                        className={'btn smallBtn' + (keep ? ' chosenKeep' : '')}
                        disabled={locked}
                        aria-label={r.name + (value ? ' 取消选择' : ' 未变')}
                        aria-pressed={keep}
                        onClick={() => edit(r.id, value ? '' : 'keep')}
                      >
                        {keep && <Check size={13} />}
                        {keep ? '未变' : value ? '撤销' : '未变'}
                      </button>
                    </div>
                  )
                })}
                {!shown.length && <p className="small">没有符合筛选条件的账户。</p>}
              </div>
              <div className="monthSave">
                {!preview && task.alert}
                {!!invalid.length && (
                  <p role="alert" className="negative">
                    请检查 {invalid[0].name} 的实数，负债也填正数。
                  </p>
                )}
                <div className="row wrap spaced">
                  <div>
                    <b>本次选择 {selected.length} 项</b>
                    <small>
                      共 {rows.length} 项，未选 {rows.length - selected.length} 项保持原值
                    </small>
                  </div>
                  <div className="row wrap">
                    <button
                      className="btn"
                      disabled={!dirty || !selected.length || !!invalid.length || stale || locked}
                      onClick={() => save('checklist_draft')}
                    >
                      <Save size={15} />
                      暂存清单
                    </button>
                    <button
                      className="btn primary"
                      disabled={!selected.length || !!invalid.length || stale || locked}
                      onClick={() => {
                        task.fail('')
                        confirm(true)
                      }}
                    >
                      <ClipboardCheck size={16} />
                      核对并更新
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </Panel>
      )}
      {preview && (
        <Dialog
          title="确认更新账户余额"
          desc={on + ' · ' + selected.length + ' 项，包含筛选隐藏的已选账户。'}
          close={() => confirm(false)}
        >
          <form
            className="stack compact"
            onSubmit={(e) => {
              e.preventDefault()
              save('checklist')
            }}
          >
            <Note>同日以本次实数为准。不会覆盖之后日期的余额，不会生成或修改冻结报表。</Note>
            <div className="monthPreview">
              {selected.map((r) => (
                <div key={r.id} className="pair">
                  <span>
                    {r.name}
                    <small>{accountLabel(r)}</small>
                  </span>
                  <div>
                    <UnitAmount value={items[r.id] === 'keep' ? r.base : items[r.id]} unit={r.unit} />
                    <small className={items[r.id] !== 'keep' && Number(items[r.id]) === 0 ? 'negative' : ''}>
                      {items[r.id] === 'keep'
                        ? '确认未变'
                        : (Number(items[r.id]) === 0 ? '清零 · ' : '') + '原值 ' + r.base}
                    </small>
                  </div>
                </div>
              ))}
            </div>
            {stale && <Note warn>账本已有更新，请重新读取清单。</Note>}
            {task.alert}
            <Actions label="确认更新余额" disabled={locked || stale} cancel={() => confirm(false)} />
          </form>
        </Dialog>
      )}
    </div>
  )
}
