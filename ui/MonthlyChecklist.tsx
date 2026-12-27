import { countLabel, notice, tx } from './i18n'
import { cash, storedPercent } from './amounts'
import { useEffect, useState, type ClipboardEvent } from 'react'
import { Module, PageLayout } from './PageLayout'
import { usePreview, useResource } from './useResource'
import { MonthComparison } from './MonthComparison'
import { Check, ClipboardCheck, Save } from 'lucide-react'
import { api, errorText } from './api'
import {
  Dialog,
  Empty,
  Loading,
  Note,
  Panel,
  Tag,
  UnitAmount,
  monthEnd,
  previousMonthEnd,
  time,
  useBook,
  useTask,
  useWindowGuard,
  balance,
} from './shared'
import { reportBookName } from './reports'

export type Account = {
  id: string
  name: string
  book: string
  category: string
  categoryLabel?: string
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
  historyOnly: boolean
  items: Entries
  saved: string
  conflicts: { name: string; unit: string; value: string }[]
}

function accountLabel(r: Account, scopes: Record<string, string>) {
  return [
    scopes[r.book],
    r.categoryLabel || tx(r.category),
    r.institution,
    r.network,
    +r.share > 0 ? tx('划拨 {0}', storedPercent(r.share)) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

const valid = (v: string) => v === 'keep' || /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)
const same = (a: Entries, b: Entries) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, v]) => b[id] === v)

export function MonthlyChecklist({ on, date }: { on: string; date: (next: string) => void }) {
  const { state, go, mutate, busy, msg, open, scope } = useBook()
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
  const stale = packet && state.rev !== packet.rev
  const locked = busy || task.pending
  const rows = packet?.rows || []
  const selected = rows.filter((r) => items[r.id])
  const invalid = selected.filter((r) => !valid(items[r.id]))
  const shown = rows.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'pending' && !r.done) ||
        (filter === 'selected' && items[r.id]) ||
        (filter === 'debt' && r.debt) ||
        filter === r.book) &&
      [r.name, r.categoryLabel || tx(r.category), r.unit, r.institution, r.network]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const reports = state.reports.filter((r) => r.kind === 'month' && r.current && r.on.startsWith(month))
  const latest = reports.find((r) => r.scope === scope) ?? reports[0]
  const complete = reports.some((r) => r.on === on)
  const future = on > today
  const editable = !future && !complete
  const drafts = checklist.drafts.filter((d) => d === monthEnd(d))
  const legacy = checklist.drafts.filter((d) => d !== monthEnd(d))

  useEffect(() => {
    if (packet && !dirty && packet.rev !== state.rev && !locked && !preview) reset(on)
  }, [state.rev, packet, dirty, locked, preview, on])
  useEffect(() => {
    if (!editable) return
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
  }, [on, refresh, editable])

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
    if (locked || (dirty && !window.confirm(tx('有未保存的对账内容，放弃修改并重新加载吗？')))) return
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
      task.fail(tx('请按当前显示顺序粘贴单列非负数，行数不能超过剩余账户。'))
      return
    }
    const next = { ...items }
    values.forEach((value, i) => {
      if (value) next[shown[index + i].id] = value
    })
    set(next)
    task.fail('')
    msg(tx('已填入 {0} 项，空白行已跳过，请核对后保存', values.filter(Boolean).length))
  }
  function save(action: 'checklist_draft' | 'checklist_discard') {
    if (!packet || locked || stale) return
    if (
      action === 'checklist_discard' &&
      !window.confirm(tx('清除 {0} 的对账草稿和页面填写内容？已保存的余额不会改变。', on))
    )
      return
    void task.run(async () => {
      const message = action === 'checklist_draft' ? tx('对账草稿已保存，余额未变') : tx('已清除对账草稿')
      await mutate(action, { on, items, rev: packet.rev }, message)
      reset(on)
    })
  }

  return (
    <>
      <PageLayout page="checklist" className="monthlyPage">
        <Module id="month" label={tx('对账月份与草稿')}>
          <section className="panel stack compact">
            <div className="row wrap spaced">
              <div>
                <h2>
                  {month} · {complete ? tx('已对账') : future ? tx('未到月末') : tx('月末对账')}
                </h2>
              </div>
              <div className="row wrap monthSelect">
                <input
                  type="month"
                  aria-label={tx('对账月份')}
                  min="1900-01"
                  max={today.slice(0, 7)}
                  value={month}
                  onChange={(e) => {
                    const m = e.target.value
                    if (m && e.target.validity.valid) switchDate(monthEnd(m))
                  }}
                />
                <button className="link" onClick={() => switchDate(monthEnd(today))}>
                  {tx('本月')}
                </button>
                <button className="link" onClick={() => switchDate(previousMonthEnd(today))}>
                  {tx('上月')}
                </button>
              </div>
            </div>
            <div className="row wrap spaced monthStatus">
              {latest && (
                <button className="link" onClick={() => open({ type: 'snapshot', id: latest.id })}>
                  {reportBookName(latest, { fallback: state.bookNames })}
                  {tx('月报 ·')} {latest.on} {tx('· 第')} {latest.version} {tx('版')}
                </button>
              )}
              {future && (
                <small>
                  {on} {tx('开放本月对账，往月可补办。')}
                </small>
              )}
              {editable && (
                <small>
                  {tx('截至')} {on}
                </small>
              )}
            </div>
            {!!drafts.length && (
              <div className="row wrap draftList">
                <small>{tx('对账草稿')}</small>
                {drafts.map((d) => (
                  <button className="link" key={d} onClick={() => switchDate(d)}>
                    {d}
                  </button>
                ))}
              </div>
            )}
            <LegacyDrafts />
            {legacy.map((d) => (
              <OldWorksheet key={d} on={d} />
            ))}
          </section>
        </Module>
        {(editable || complete) && (
          <Module id="work" label={complete ? tx('已确认月报') : tx('全部账户与负债')}>
            {!editable ? (
              complete && (
                <div className="statementGrid">
                  {reports.map((r) => (
                    <button
                      className="panel settledBook"
                      key={r.id}
                      onClick={() => open({ type: 'snapshot', id: r.id })}
                    >
                      <small>
                        {reportBookName(r, { fallback: state.bookNames })}
                        {tx('净资产')}
                      </small>
                      <strong>{cash(r.net)}</strong>
                    </button>
                  ))}
                </div>
              )
            ) : error ? (
              <Note warn>
                {error}{' '}
                <button className="link" onClick={() => switchDate(on)}>
                  {tx('重试')}
                </button>
              </Note>
            ) : !packet ? (
              <Loading />
            ) : (
              <Panel
                className="monthAccounts"
                title={tx('全部账户与负债')}
                action={
                  packet.saved && (
                    <button
                      className="link dangerText"
                      disabled={locked || stale}
                      onClick={() => save('checklist_discard')}
                    >
                      {tx('清除草稿')}
                    </button>
                  )
                }
              >
                {packet.saved && (
                  <small>
                    {tx('已读取')} {time(packet.saved)} {tx('暂存的草稿')}
                  </small>
                )}
                {!!packet.conflicts.length && (
                  <Note warn>
                    <div>
                      {tx('以下账户已变化。请核对后重新暂存或清除草稿。')}
                      {packet.conflicts.map((r, i) => (
                        <div key={i}>
                          {r.name} · {balance(state, r.value, r.unit)} {r.unit}
                        </div>
                      ))}
                    </div>
                  </Note>
                )}
                {stale && (
                  <Note warn>
                    {tx('账本已有更新，请重新核对后保存。')}
                    <button className="link" onClick={() => switchDate(on)}>
                      {tx('重新读取')}
                    </button>
                  </Note>
                )}
                {packet.historyOnly ? (
                  <Empty
                    title={tx('该月只有历史记录')}
                    desc={tx('可按月末记录核对入报范围，已关闭账户的余额不会改写。')}
                    action={
                      <button
                        className="btn"
                        disabled={locked || stale || !!packet.conflicts.length}
                        onClick={() => confirm(true)}
                      >
                        {tx('核对历史账户')}
                      </button>
                    }
                  />
                ) : !rows.length ? (
                  <Empty
                    title={tx('该日没有可核对的账户')}
                    desc={tx('请选择其他月份或先添加账户。')}
                    action={
                      <button className="btn" onClick={() => go('accounts')}>
                        {tx('账户与资产')}
                      </button>
                    }
                  />
                ) : (
                  <>
                    <div className="row wrap monthFilters">
                      <input
                        aria-label={tx('搜索清单')}
                        placeholder={tx('搜索账户、分类、机构或币种')}
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                      <select
                        aria-label={tx('筛选清单')}
                        value={filter}
                        onChange={(e) => show(e.target.value)}
                      >
                        <option value="all">{tx('全部账户')}</option>
                        <option value="pending">{tx('仅待核')}</option>
                        <option value="selected">{tx('本次选择')}</option>
                        {Object.entries(state.owners).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                        <option value="debt">{tx('负债')}</option>
                      </select>
                      <span className="grow" />
                      <button className="link" aria-expanded={compare} onClick={() => showCompare(!compare)}>
                        {compare ? tx('收起环比') : tx('查看月度环比')}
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
                        <span>{tx('账户与归属')}</span>
                        <span>{tx('参考余额 · 上次核对')}</span>
                        <span title={tx('填写全额，负债填正数。留空沿用原值，填 0 清零。')}>
                          {tx('本次余额')}
                        </span>
                        <span>{tx('操作')}</span>
                      </div>
                      {shown.map((r, i) => {
                        const value = items[r.id]
                        const keep = value === 'keep'
                        return (
                          <div key={r.id} className={'monthLine' + (value ? ' picked' : '')}>
                            <div>
                              <b>{r.name}</b> {r.debt && <Tag kind="warn">{tx('负债')}</Tag>}
                              <small>{accountLabel(r, state.bookNames)}</small>
                            </div>
                            <div className="monthBase">
                              <UnitAmount value={r.base} unit={r.unit} />
                              <small className={r.done ? 'positive' : ''}>
                                {r.checked} · {r.done ? tx('已核对') : tx('待核')}
                              </small>
                            </div>
                            <div className="monthValue">
                              <input
                                aria-label={tx('{0} 清单实数', r.name)}
                                inputMode="decimal"
                                disabled={locked}
                                aria-invalid={!!value && !valid(value)}
                                placeholder={r.debt ? tx('未偿余额') : tx('余额或数量')}
                                value={keep ? r.base : value || ''}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => edit(r.id, e.target.value === 'keep' ? '' : e.target.value)}
                                onPaste={(e) => paste(e, i)}
                                onKeyDown={(e) => {
                                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                                  e.preventDefault()
                                  const inputs = e.currentTarget
                                    .closest('.monthRows')
                                    ?.querySelectorAll('input')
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
                              aria-label={r.name + (value ? tx(' 取消选择') : tx(' 未变'))}
                              aria-pressed={keep}
                              onClick={() => edit(r.id, value ? '' : 'keep')}
                            >
                              {keep && <Check size={13} />}
                              {keep ? tx('未变') : value ? tx('撤销') : tx('未变')}
                            </button>
                          </div>
                        )
                      })}
                      {!shown.length && <p className="small">{tx('没有符合筛选条件的账户。')}</p>}
                    </div>
                    <div className="monthSave">
                      {!preview && task.alert}
                      {!!invalid.length && (
                        <p role="alert" className="negative">
                          {tx('请检查')} {invalid[0].name} {tx('的实数，负债也填正数。')}
                        </p>
                      )}
                      <div className="row wrap spaced">
                        <div>
                          <b>
                            {tx('已填')} {selected.length} {countLabel(selected.length, '项')}
                          </b>
                          <small>
                            {tx('其余')} {rows.length - selected.length} {tx('项沿用参考余额')}
                          </small>
                        </div>
                        <div className="row wrap">
                          <button
                            className="btn"
                            disabled={!dirty || !selected.length || !!invalid.length || stale || locked}
                            onClick={() => save('checklist_draft')}
                          >
                            <Save size={15} />
                            {tx('暂存草稿')}
                          </button>
                          <button
                            className="btn primary"
                            disabled={!!invalid.length || stale || locked || !!packet.conflicts.length}
                            onClick={() => {
                              task.fail('')
                              confirm(true)
                            }}
                          >
                            <ClipboardCheck size={16} />
                            {tx('完成对账')}
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </Panel>
            )}
          </Module>
        )}
      </PageLayout>
      {editable && preview && packet && (
        <MonthlyConfirmation
          packet={packet}
          hiddenCount={selected.length - shown.filter((r) => items[r.id]).length}
          items={items}
          close={() => confirm(false)}
          finish={() => reset(on)}
        />
      )}
    </>
  )
}

type Proposal = {
  pin: string
  totals: {
    scope: string
    net: string | null
    assets: string | null
    debts: string | null
    version: number
  }[]
  missing: string[]
  stale: string[]
  transit: string[]
  history: {
    id: string
    name: string
    book: string
    base: string
    unit: string
    reports: { scope: string; percent: string }[]
  }[]
  checks: { name: string; reason: string; kind: string }[]
}

function MonthlyConfirmation({
  packet,
  hiddenCount,
  items,
  close,
  finish,
}: {
  packet: Packet
  hiddenCount: number
  items: Entries
  close: () => void
  finish: () => void
}) {
  const { state, mutate, busy } = useBook()
  const { rows, on, rev } = packet
  const { data: report, error } = usePreview<Proposal>('monthly-preview', { on, items, rev })
  const [staleOk, accept] = useState(false)
  const [transitOk, include] = useState(false)
  const [note, write] = useState('')
  const task = useTask()
  const stale = state.rev !== rev
  const selected = rows.filter((r) => items[r.id])
  const rest = rows.filter((r) => !items[r.id])
  const blocked = stale || busy || task.pending
  const excluded = report?.history.filter((r) => !r.reports.length).length ?? 0
  const canReport =
    report &&
    !!report.totals.length &&
    !report.missing.length &&
    (!report.stale.length || staleOk) &&
    (!report.transit.length || transitOk)

  function save(full: boolean) {
    if (blocked || (full && !canReport)) return
    void task.run(async () => {
      if (full) {
        await mutate(
          'reconcile',
          {
            on,
            items,
            rev,
            pin: report!.pin,
            confirm: true,
            note,
            acceptedStale: staleOk ? report!.stale : [],
            transitOk,
          },
          tx('{0} 月报已保存', on.slice(0, 7)),
        )
      } else {
        await mutate('checklist', { on, items, rev }, tx('仅更新 {0} 项余额，月报未变', selected.length))
      }
      finish()
    })
  }
  return (
    <Dialog
      title={tx('确认月度对账')}
      desc={on + ' · ' + rows.length + tx(' 个在用账户')}
      close={() => {
        if (!task.pending) close()
      }}
      large
    >
      <div className="stack compact settlement">
        {error ? (
          <Note warn>{error}</Note>
        ) : !report ? (
          <Loading />
        ) : (
          <>
            {!report.totals.length && <Note warn>{tx('该月没有可计入月报的账户，无法保存空报表。')}</Note>}
            {!!report.missing.length && (
              <Note warn>
                {tx('缺少')} {report.missing.join(tx('、'))} {tx('报价，请先在行情中心补齐当日报价。')}
                {selected.length > 0 && tx('也可先更新已填余额。')}
              </Note>
            )}
            <div className="statementGrid">
              {report.totals.map((t) => (
                <div key={t.scope}>
                  <span>
                    {state.bookNames[t.scope]}
                    {tx('净资产')}
                  </span>
                  <strong>{cash(t.net)}</strong>
                  <small>
                    {tx('资产')} {cash(t.assets)} {tx('· 负债')} {cash(t.debts)}
                  </small>
                </div>
              ))}
            </div>
            {report.totals.some((t) => t.version > 1) && (
              <Note>{tx('本月已有旧版期中报表，将保留历史版本。')}</Note>
            )}
            {!!report.history.length && (
              <details className="historyScope" open={excluded > 0 || packet.historyOnly}>
                <summary>
                  {tx('历史账户 · 已计入')} {report.history.length - excluded} {tx('项，未计入')} {excluded}{' '}
                  {countLabel(excluded, '项')}
                </summary>
                <div className="monthPreview">
                  {report.history.map((r) => (
                    <div key={r.id} className="pair">
                      <span>
                        <b>{r.name}</b>
                        <small>
                          {state.bookNames[r.book]}
                          {!state.owners[r.book] && tx('（账本已删除）')}
                        </small>
                        <small className={r.reports.length ? '' : 'negative'}>
                          {r.reports.length ? (
                            <>
                              {tx('计入')}
                              {r.reports.map((v, i) => (
                                <span key={v.scope}>
                                  {state.bookNames[v.scope]}
                                  {v.percent !== '100' && ' ' + storedPercent(v.percent)}
                                  {i < r.reports.length - 1 && '、'}
                                </span>
                              ))}
                            </>
                          ) : (
                            tx('未计入本次月报，无需补价')
                          )}
                        </small>
                      </span>
                      <div>
                        <UnitAmount value={r.base} unit={r.unit} />
                        {r.reports.some((v) => v.percent !== '100') && <small>{tx('原账户全额')}</small>}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {!!report.transit.length && (
              <label className="check">
                <input type="checkbox" checked={transitOk} onChange={(e) => include(e.target.checked)} />
                {tx('已核实在途款 ·')} {report.transit.join(tx('、'))}
              </label>
            )}
            {!!report.stale.length && (
              <label className="check">
                <input type="checkbox" checked={staleOk} onChange={(e) => accept(e.target.checked)} />
                {tx('同意使用延迟报价 ·')} {report.stale.join(tx('、'))}
              </label>
            )}
            {!!report.checks.length && (
              <details className="reviewChecks">
                <summary>
                  {tx('请留意')} {report.checks.length} {tx('项数据提示')}
                </summary>
                {report.checks.map((c, i) => (
                  <p key={i}>
                    {c.name} · {notice(c.reason)}
                  </p>
                ))}
              </details>
            )}
          </>
        )}
        {!!selected.length && (
          <>
            <b>
              {tx('已填')} {selected.length} {countLabel(selected.length, '项')}
              {hiddenCount > 0 && tx(' · 其中 {0} 项在筛选范围外', hiddenCount)}
            </b>
            <div className="monthPreview">
              {selected.map((r) => (
                <div key={r.id} className="pair">
                  <span>
                    {r.name}
                    <small>{accountLabel(r, state.bookNames)}</small>
                  </span>
                  <div>
                    <UnitAmount value={items[r.id] === 'keep' ? r.base : items[r.id]} unit={r.unit} />
                    <small className={items[r.id] !== 'keep' && Number(items[r.id]) === 0 ? 'negative' : ''}>
                      {items[r.id] === 'keep'
                        ? tx('确认未变')
                        : (Number(items[r.id]) === 0 ? tx('清零 · ') : '') +
                          tx('原值 ') +
                          balance(state, r.base, r.unit)}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        {!!rest.length && (
          <details>
            <summary>
              {tx('保存月报将一并确认其余')} {rest.length} {tx('项余额未变')}
            </summary>
            <div className="monthPreview">
              {rest.map((r) => (
                <div key={r.id} className="pair">
                  <span>
                    {r.name}
                    <small>
                      {accountLabel(r, state.bookNames)} · {r.checked}
                    </small>
                  </span>
                  <UnitAmount value={r.base} unit={r.unit} />
                </div>
              ))}
            </div>
          </details>
        )}
        {report && report.totals.length > 0 && !report.missing.length && (
          <input
            maxLength={600}
            aria-label={tx('对账备注')}
            placeholder={tx('备注（选填）')}
            value={note}
            onChange={(e) => write(e.target.value)}
          />
        )}
        {stale && <Note warn>{tx('账本已更新，请重新读取。')}</Note>}
        {task.alert}
        <div className="actions">
          {selected.length > 0 && !!report?.missing.length && (
            <button type="button" className="link" disabled={blocked} onClick={() => save(false)}>
              {tx('仅更新已填余额')}
            </button>
          )}
          <span className="grow" />
          <button className="btn" disabled={busy || task.pending} onClick={close}>
            {tx('返回修改')}
          </button>
          <button className="btn primary" disabled={blocked || !canReport} onClick={() => save(true)}>
            {tx('确认并保存月报')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function OldWorksheet({ on }: { on: string }) {
  const { state, mutate } = useBook()
  const [expanded, toggle] = useState(false)
  const task = useTask()
  const { data, error } = useResource<Packet>(expanded ? 'checklist?on=' + on : null, state.rev)
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {tx('旧版月中草稿 ·')} {on}
      </summary>
      {data && (
        <>
          {data.rows
            .filter((r) => data.items[r.id])
            .map((r) => (
              <div key={r.id} className="pair">
                <span>{r.name}</span>
                <b>
                  {balance(state, data.items[r.id] === 'keep' ? r.base : data.items[r.id], r.unit)} {r.unit}
                </b>
              </div>
            ))}
          {data.conflicts.map((r, i) => (
            <div className="pair" key={i}>
              <span>{r.name}</span>
              <b>
                {balance(state, r.value, r.unit)} {r.unit}
              </b>
            </div>
          ))}
          <button
            className="link dangerText"
            disabled={task.pending}
            onClick={() => {
              if (window.confirm(tx('清除这份旧版草稿？')))
                void task.run(async () => {
                  await mutate('checklist_discard', { on, rev: data.rev }, tx('已清除草稿'))
                })
            }}
          >
            {tx('清除草稿')}
          </button>
        </>
      )}
      {error && <Note warn>{error}</Note>}
      {task.alert}
    </details>
  )
}
function LegacyDrafts() {
  const { state } = useBook()
  if (!state.drafts.length) return null
  return (
    <details className="legacyDrafts">
      <summary>
        {tx('旧版草稿 ·')} {state.drafts.length} {tx('份')}
      </summary>
      {state.drafts.map((d) => (
        <details key={d.id}>
          <summary>
            {d.on} · {state.bookNames[d.scope]} · {d.kind === 'month' ? tx('月报') : tx('时点')} ·{' '}
            {tx(d.state)}
          </summary>
          {d.note && <p>{d.note}</p>}
          {Object.entries(d.items)
            .filter(([, v]) => v.mode !== 'unchecked')
            .map(([id, v]) => {
              const p = state.positions.find((p) => p.id === id)
              return (
                <div className="pair" key={id}>
                  <span>
                    {p?.name || tx('历史账户')}
                    <small>{v.note}</small>
                  </span>
                  <b>
                    {v.mode === 'keep'
                      ? tx('当时标记未变')
                      : balance(state, v.mode === 'zero' ? '0' : v.value, p?.unit || '') +
                        ' ' +
                        (p?.unit || '')}
                  </b>
                </div>
              )
            })}
        </details>
      ))}
    </details>
  )
}
