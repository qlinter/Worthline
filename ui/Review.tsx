import { createPortal } from 'react-dom'
import { useState, useEffect, useRef, ClipboardEvent } from 'react'
import { ArrowRight, CheckCheck, ChevronRight, Download, Lock, Printer, RefreshCw } from 'lucide-react'
import { api, errorText } from './api'
import {
  Field,
  Tag,
  Panel,
  Note,
  Select,
  Dialog,
  Actions,
  Loading,
  Empty,
  Tabs,
  useTask,
  useBook,
  qty,
  balance,
  UnitAmount,
  cash,
  time,
  tone,
  quoted,
  scopes,
  monthEnd,
  previousMonthEnd,
  useWindowGuard,
  reviewModes,
} from './shared'
import type { View, Line, Item, Delta, Report, Snapshot, Draft } from './types'
import { pointsOf } from './Overview'
import { Trend } from './Charts'

import { EvidenceList } from './Evidence'

type Packet = { view: View; pin: string; rev: number; base: Report | null; draft: Draft | null }
type Items = Record<string, Item>
type Proposal = Pick<
  Snapshot,
  'assets' | 'debts' | 'cash' | 'net' | 'diff' | 'count' | 'version' | 'stale'
> & { checks: { name: string; reason: string; kind: string }[] }
const modes = { unchecked: '本期未核', keep: '确认参考值', actual: '填写实数', zero: '已清零' }
function amount(line: Line, item: Item) {
  return item.mode === 'zero' ? '0' : item.mode === 'actual' ? item.value : line.base
}
const valid = (s: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s.trim()) && Number.isFinite(+s)
function difference(value: string, expected: string) {
  if (!valid(value) || value.length > 64) return ''
  const scale = Math.max(value.trim().split('.')[1]?.length || 0, expected.split('.')[1]?.length || 0)
  function integer(s: string) {
    const [a, b = ''] = s.trim().split('.')
    return BigInt((a || '0') + b.padEnd(scale, '0'))
  }
  const d = integer(value) - integer(expected)
  if (!scale || !d) return d.toString()
  const raw = (d < 0n ? -d : d).toString().padStart(scale + 1, '0')
  const suffix = raw.slice(-scale).replace(/0+$/, '')
  return (d < 0n ? '-' : '') + raw.slice(0, -scale) + (suffix ? '.' + suffix : '')
}
function reference(l: Line) {
  // Only a change to the confirmed account should invalidate its balance confirmation.
  return JSON.stringify([
    l.observation,
    l.base,
    l.unit,
    l.name,
    l.category,
    l.book,
    l.use,
    l.share,
    l.portion,
  ])
}
function reportLabel(r: Report) {
  return r.on + ' · ' + (r.kind === 'month' ? '月报' : '时点') + ' v' + r.version
}
export function Review({ date, kind: initial }: { date?: string; kind?: string }) {
  const { scope, state, open, mutate, refresh, refreshing, go, msg } = useBook()
  const [on, setDay] = useState(date || state.today),
    [kind, setKind] = useState(initial || 'point')
  const [packet, load] = useState<Packet>(),
    [items, set] = useState<Items>({}),
    [note, write] = useState(''),
    [reason, why] = useState(''),
    [filter, find] = useState('')
  const [verified, accept] = useState(false),
    [transitOk, transit] = useState(false),
    [dirty, mark] = useState(false)
  const [preview, display] = useState(false),
    [confirm, ask] = useState(false),
    [proposal, propose] = useState<Proposal>()
  const [paste, pasteTo] = useState<{ id: string; value: string; name: string }[]>([])
  const task = useTask(),
    copy = useTask(),
    [loadingError, fail] = useState('')
  const seq = useRef(0)
  useWindowGuard(dirty)
  async function fetchReview(next: string, k: string, keep = false) {
    const req = ++seq.current
    fail('')
    task.fail('')
    copy.fail('')
    if (!keep) load(undefined)
    if (!next) {
      fail('请选择日期')
      return
    }
    try {
      const p = await api<Packet>('review?on=' + next + '&scope=' + scope + '&kind=' + k)
      if (req !== seq.current) return
      load(p)
      find('')
      accept(false)
      transit(false)
      const saved = p.draft?.kind === k ? p.draft : undefined
      const source = keep ? items : saved?.items
      const nextItems: Items = {}
      let stale = false
      for (const line of p.view.lines) {
        if (line.transit) continue
        const item = source?.[line.id]
        if (item?.mode === 'keep') {
          const current = reference(line)
          const changed = item.reference ? item.reference !== current : !saved || saved.baseRev + 1 !== p.rev
          stale ||= changed
          nextItems[line.id] = changed ? { mode: 'unchecked', value: '' } : { ...item, reference: current }
        } else nextItems[line.id] = item || { mode: 'unchecked', value: '' }
      }
      if (stale) msg('部分账户参考值可能有变化，请重新核对未核项')
      set(nextItems)
      if (keep) return
      write(saved?.note || '')
      why('')
      mark(false)
    } catch (e) {
      if (req === seq.current) fail(errorText(e))
    }
  }
  useEffect(() => {
    void fetchReview(on, kind)
  }, [])
  function change(next: string, k: string) {
    if (dirty && !window.confirm('本次盘点有未保存内容，确定切换日期或类型吗？')) return
    setDay(next)
    setKind(k)
    mark(false)
    void fetchReview(next, k)
  }
  const view = packet?.view
  const lines = view?.lines.filter((l) => !l.transit) ?? []
  const shown = lines.filter((l) =>
    [l.name, l.institution, l.unit, l.category].join(' ').toLowerCase().includes(filter.toLowerCase()),
  )
  const pending = lines.filter(
    (l) => items[l.id]?.mode === 'unchecked' || !valid(amount(l, items[l.id])),
  ).length
  const diff = lines.filter(
    (l) => items[l.id].mode !== 'unchecked' && difference(amount(l, items[l.id]), l.base) !== '0',
  )
  const nonzero = (view?.lines || []).filter(
    (l) => Number(l.transit ? l.value : amount(l, items[l.id])) !== 0,
  )
  const missing = new Set(nonzero.flatMap((l) => l.required.filter((s) => !view?.prices[s])))
  const stale = [...new Set(nonzero.flatMap((l) => l.required.filter((s) => view?.prices[s]?.stale)))]
  const estimated = (view?.lines || []).reduce((n, l) => {
    const val = l.transit ? Number(l.value) : Number(amount(l, items[l.id])) * Number(l.portion)
    return n + val * Number(l.fx) * Number(l.price) * l.sign
  }, 0)
  function patch(id: string, part: Partial<Item>) {
    mark(true)
    set((old) => ({ ...old, [id]: { ...old[id], ...part } }))
  }
  function handlePaste(e: ClipboardEvent<HTMLInputElement>, i: number) {
    const raw = e.clipboardData.getData('text/plain').replace(/\r/g, '')
    if (!raw.includes('\n') && !raw.includes('\t')) return
    e.preventDefault()
    const values = raw
      .replace(/\n$/, '')
      .split('\n')
      .map((v) => v.trim())
    if (raw.includes('\t') || values.length > shown.length - i) {
      msg('请粘贴一列，且行数不能超过当前剩余账户', true)
      return
    }
    const normalized = values.map((s) => (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replaceAll(',', '') : s))
    pasteTo(
      normalized.map((s, j) => ({
        id: shown[i + j].id,
        value: s,
        name: shown[i + j].name + ' · ' + shown[i + j].unit,
      })),
    )
  }
  function applyPaste() {
    const next = { ...items }
    paste.forEach((p) => {
      next[p.id] = { value: p.value, mode: p.value ? 'actual' : 'unchecked' }
    })
    set(next)
    mark(true)
    pasteTo([])
  }
  const payload = {
    on,
    scope,
    kind,
    items,
    note,
    reason,
    transitOk,
    staleOk: verified,
    pin: packet?.pin,
    rev: packet?.rev,
    baseId: packet?.base?.id || '',
  }
  async function save(tentative = false) {
    await mutate('draft', { ...payload, tentative }, tentative ? '已暂结，不计入正式趋势' : '草稿已保存')
    mark(false)
    await fetchReview(on, kind, true)
  }
  async function prepare() {
    propose(undefined)
    ask(true)
    await copy.run(async () => propose(await api<Proposal>('review/preview', payload)))
  }
  async function finish() {
    const result = await mutate('freeze', payload, '已冻结 ' + on + ' 的盘点结果')
    delete document.documentElement.dataset.editing
    mark(false)
    ask(false)
    go('history')
    if (result.id) open({ type: 'snapshot', id: result.id })
  }
  return (
    <div className="stack">
      <section className="panel reviewTop">
        <div className="row wrap">
          <Tabs
            items={reviewModes}
            value={kind}
            onChange={(k) => {
              if (k === kind) return
              if (k === 'point') return change(on && on <= state.today ? on : state.today, k)
              const month = on.slice(0, 7)
              change(
                month && month < state.today.slice(0, 7) ? monthEnd(month) : previousMonthEnd(state.today),
                k,
              )
            }}
          />
          <input
            aria-label="盘点日期"
            type={kind === 'month' ? 'month' : 'date'}
            value={kind === 'month' ? on.slice(0, 7) : on}
            max={kind === 'month' ? state.today.slice(0, 7) : state.today}
            onChange={(e) => {
              const v = e.target.value
              if (!v) {
                change('', kind)
                return
              }
              change(kind === 'month' ? monthEnd(v) : v, kind)
            }}
          />
          <button className="link" onClick={() => change(state.today, 'point')}>
            今天
          </button>
          <button className="link" onClick={() => change(previousMonthEnd(state.today), 'month')}>
            上月末
          </button>
          <span className="grow" />
          <button
            className="btn smallBtn"
            disabled={!on || refreshing || state.market.offline}
            onClick={() => refresh(on)}
          >
            <RefreshCw size={14} />
            {on === state.today ? '请求新行情' : '补取历史行情'}
          </button>
          <button className="btn smallBtn" disabled={!on} onClick={() => fetchReview(on, kind, true)}>
            重新取值
          </button>
        </div>
        {state.drafts.some((d) => d.scope === scope) && (
          <div className="row wrap draftList">
            <small>已保存</small>
            {state.drafts
              .filter((d) => d.scope === scope)
              .map((d) => (
                <button key={d.id} className="link" onClick={() => change(d.on, d.kind)}>
                  {d.on} · {d.kind === 'month' ? '月报' : '时点'} · {d.state}
                </button>
              ))}
          </div>
        )}
      </section>
      {loadingError ? (
        <Note warn>{loadingError}</Note>
      ) : !packet || !view ? (
        <Loading />
      ) : !lines.length ? (
        <div className="panel">
          <Empty
            title="该日期没有持仓"
            desc="检查首次记录日期或添加账户。"
            action={
              <button className="btn" onClick={() => go('accounts')}>
                查看账户
              </button>
            }
          />
        </div>
      ) : (
        <>
          {scope === 'family' && view.pendingOwners.length > 0 && (
            <Note warn>教育基金可能重复，请先核实归属。</Note>
          )}
          {packet.rev !== state.rev && <Note warn>账本已更新，请重新取值并核对本期实数。</Note>}
          {packet.base && <Note>正在修订 {reportLabel(packet.base)}，保留原版。</Note>}
          {!!missing.size && (
            <Note warn>
              缺少 {Array.from(missing).join('、')} 报价。更新后请重新取值，或{' '}
              <button
                className="link"
                onClick={() => open({ type: 'price', date: on, symbol: [...missing][0] })}
              >
                填写报价
              </button>
              。
            </Note>
          )}
          {refreshing && <Tag>正在更新，完成后请重新取值</Tag>}
          <Panel
            title={'盘点表 · ' + on}
            action={
              <Tag kind={pending ? 'warn' : 'ok'}>
                {lines.length - pending} / {lines.length} 已核
              </Tag>
            }
          >
            <div className="progressBar">
              <i style={{ width: (100 * (lines.length - pending)) / lines.length + '%' }} />
            </div>
            <p className="small muted reviewHint">填全额或粘贴一列。留空为未核，填 0 清零。</p>
            <div className="row wrap spaced">
              <input
                placeholder="筛选账户、分类或单位"
                value={filter}
                onChange={(e) => find(e.target.value)}
              />
              <button
                className="btn smallBtn"
                onClick={() => {
                  display(true)
                }}
                disabled={!shown.length}
              >
                <CheckCheck size={16} />
                核对未变项
              </button>
            </div>
            <div className="tableScroll reviewTable">
              <table>
                <thead>
                  <tr>
                    <th>账户 / 单位</th>
                    <th className="num">上次实数</th>
                    <th className="num">参考值</th>
                    <th className="num">本期实数</th>
                    <th>核对状态</th>
                    <th className="num">原值差额</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p, i) => {
                    const item = items[p.id],
                      n = amount(p, item),
                      ok = valid(n)
                    return (
                      <tr key={p.id}>
                        <td>
                          <b>{p.name}</b>
                          <small>
                            {p.unit}
                            {+p.portion !== 1 ? ' · 全额录入' : ''}
                          </small>
                        </td>
                        <td className="num">
                          {balance(p.actual, p.unit)}
                          <small>
                            <time>{p.checked}</time>
                          </small>
                        </td>
                        <td className="num">{balance(p.base, p.unit)}</td>
                        <td className="num">
                          <input
                            aria-label={p.name + ' 本期实数'}
                            className={!ok ? 'invalid' : ''}
                            inputMode="decimal"
                            value={item.mode === 'zero' ? '0' : item.mode === 'keep' ? p.base : item.value}
                            placeholder="未核"
                            onFocus={(e) => e.target.select()}
                            onPaste={(e) => handlePaste(e, i)}
                            onChange={(e) =>
                              patch(p.id, {
                                value: e.target.value,
                                mode: e.target.value ? 'actual' : 'unchecked',
                              })
                            }
                          />
                        </td>
                        <td>
                          <Select
                            name={p.name + ' 核对状态'}
                            value={item.mode}
                            values={modes}
                            onChange={(s) =>
                              patch(p.id, {
                                mode: s as Item['mode'],
                                value: s === 'actual' ? item.value : '',
                                reference: s === 'keep' ? reference(p) : undefined,
                              })
                            }
                          />
                        </td>
                        <td className={'num ' + tone(difference(n, p.base))}>
                          {item.mode === 'unchecked' || !ok ? '—' : balance(difference(n, p.base), p.unit)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
          <section className="panel stack compact">
            <div className="panelHead">
              <h2>确认本期</h2>
              <span className="muted small">{diff.length} 项与参考值有差异</span>
            </div>
            <details>
              <summary>查看本次使用的行情依据</summary>
              {[...new Set(view.lines.flatMap((l) => l.required))].map((s) => {
                const q = view.prices[s]
                return (
                  <div key={s} className="pair">
                    <span>
                      {s} · {q?.source || '缺价'}
                    </span>
                    <span>{q && q.price + ' ' + q.unit + ' · ' + quoted(q)}</span>
                  </div>
                )
              })}
            </details>
            <Field label="本期说明">
              <textarea
                maxLength={800}
                value={note}
                onChange={(e) => {
                  mark(true)
                  write(e.target.value)
                }}
                placeholder="记录变化原因"
              />
            </Field>
            {packet.base && (
              <Field label="修订原因">
                <input
                  value={reason}
                  onChange={(e) => {
                    mark(true)
                    why(e.target.value)
                  }}
                  placeholder="如 补录上月信用卡欠款"
                />
              </Field>
            )}
            {!!stale.length && (
              <label className="check">
                <input type="checkbox" checked={verified} onChange={(e) => accept(e.target.checked)} />
                确认使用延迟报价 {stale.join('、')}，已在本期说明中记录依据
              </label>
            )}
            {view.lines.some((l) => l.transit) && (
              <label className="check">
                <input type="checkbox" checked={transitOk} onChange={(e) => transit(e.target.checked)} />
                已核对在途转账
              </label>
            )}
            {task.alert}
            <div className="reviewFoot">
              <div>
                <small>试算净资产{pending ? ' · 含未核项' : ''}</small>
                <b>{missing.size ? '待补报价' : cash(estimated)}</b>
              </div>
              <div className="row wrap">
                <button className="btn" onClick={() => task.run(() => save(false))}>
                  保存草稿
                </button>
                <button className="btn" onClick={() => task.run(() => save(true))}>
                  暂结
                </button>
                <button
                  className="btn primary"
                  disabled={
                    !!pending ||
                    !!missing.size ||
                    state.rev !== packet.rev ||
                    (scope === 'family' && !!view.pendingOwners.length)
                  }
                  onClick={prepare}
                >
                  <Lock size={15} />
                  确认盘点
                </button>
              </div>
            </div>
          </section>
          {confirm && (
            <Dialog title={packet.base ? '确认生成修订版？' : '冻结本次盘点？'} close={() => ask(false)}>
              <form onSubmit={copy.submit(finish)}>
                <p>
                  {scopes[scope]} · {on} · {lines.length} 项
                </p>
                {proposal ? (
                  <>
                    <div className="valueBox">
                      <small>核算后净资产 · v{proposal.version}</small>
                      <h2>{cash(proposal.net)}</h2>
                      <p>
                        资产 {cash(proposal.assets)}　负债 {cash(proposal.debts)}
                      </p>
                    </div>
                    {packet.base && (
                      <p>
                        上一版净资产 {cash(packet.base.net)}，本次变化{' '}
                        {cash(Number(proposal.net) - Number(packet.base.net), 2, true)}
                      </p>
                    )}
                    {!!proposal.checks.length && (
                      <details className="reviewChecks">
                        <summary>数据检查 · {proposal.checks.length} 项提示，请核实后冻结</summary>
                        {proposal.checks.map((r, i) => (
                          <p key={i}>
                            {r.kind} · {r.name} · {r.reason}
                          </p>
                        ))}
                      </details>
                    )}
                    {proposal.diff.some((r) => +r.delta !== 0) && (
                      <details>
                        <summary>查看实数与参考值的差异</summary>
                        {proposal.diff
                          .filter((r) => +r.delta !== 0)
                          .map((r) => (
                            <div key={r.position} className="pair">
                              <span>{lines.find((p) => p.id === r.position)?.name}</span>
                              <b>
                                {qty(r.delta)} {lines.find((p) => p.id === r.position)?.unit}
                              </b>
                            </div>
                          ))}
                      </details>
                    )}
                    <p>确认后冻结持仓、行情和依据。更正会生成新版本。</p>
                  </>
                ) : copy.pending ? (
                  <Loading />
                ) : null}
                {copy.alert}
                <Actions disabled={!proposal || copy.pending} cancel={() => ask(false)} label="确认并冻结" />
              </form>
            </Dialog>
          )}
          {preview && (
            <Dialog title="确认参考值未变" close={() => display(false)}>
              <p>
                对当前筛选中的 {shown.filter((l) => items[l.id].mode === 'unchecked').length}{' '}
                个未核账户使用参考值。仅在你已经逐项对照后继续。
              </p>
              <div className="actions">
                <button className="btn" onClick={() => display(false)}>
                  取消
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    const next = { ...items }
                    shown.forEach((l) => {
                      if (next[l.id].mode === 'unchecked')
                        next[l.id] = { mode: 'keep', value: '', reference: reference(l) }
                    })
                    set(next)
                    mark(true)
                    display(false)
                  }}
                >
                  已核对，确认未变
                </button>
              </div>
            </Dialog>
          )}
          {!!paste.length && (
            <Dialog title="粘贴预览" close={() => pasteTo([])}>
              <p>将覆盖 {paste.length} 行，空白标为未核。请核对顺序。</p>
              {paste.map((p) => (
                <div className="pair" key={p.id}>
                  <span>{p.name}</span>
                  <b className={p.value && !valid(p.value) ? 'negative' : ''}>{p.value || '未核'}</b>
                </div>
              ))}
              <div className="actions">
                <button className="btn" onClick={() => pasteTo([])}>
                  取消
                </button>
                <button
                  className="btn primary"
                  disabled={paste.some((p) => !!p.value && !valid(p.value))}
                  onClick={applyPaste}
                >
                  应用到盘点表
                </button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </div>
  )
}

const captions: Record<string, string> = {
  flow: '外部净收支与费用',
  earnings: '分红与利息',
  market: '市场价格',
  fx: '汇兑影响',
  manual: '人工重估',
  scope: '范围与划拨',
  unexplained: '待解释差额',
}
export function Changes({ delta }: { delta: Delta }) {
  const max = Math.max(1, ...Object.values(delta.parts).map((v) => Math.abs(+v)))
  return (
    <div className="split">
      <Panel title="变化来源" action={<b className={tone(delta.total)}>{cash(delta.total, 2, true)}</b>}>
        <div className="moves attribution">
          {Object.entries(delta.parts).map(([k, v]) => (
            <div key={k}>
              <span>{captions[k]}</span>
              <span className="meter">
                <i className={+v < 0 ? 'down' : ''} style={{ width: (100 * Math.abs(+v)) / max + '%' }} />
              </span>
              <b className={tone(v)}>{cash(v, 2, true)}</b>
            </div>
          ))}
        </div>
        {+delta.rounding !== 0 && <small>显示尾差 {cash(delta.rounding)}</small>}
        <details>
          <summary>计算口径</summary>
          <p>
            价格与汇率影响按期初持有量计算。未能归因的余额变化列为待解释差额。「重大资产变动」单独分析，不参与此处计算。
          </p>
        </details>
        {!!delta.events.length && (
          <details>
            <summary>旧版关联流水 · {delta.events.length} 笔</summary>
            <div className="scrollList">
              {delta.events.map((e) => (
                <div key={e.id} className="pair">
                  <div>
                    <b>
                      {e.on} · {e.type}
                    </b>
                    <small>
                      {[e.src, e.dst]
                        .filter(Boolean)
                        .map((k) => delta.accounts.find((p) => p.id === k)?.name || '范围外')
                        .join(' → ')}
                    </small>
                    {e.note && <small>{e.note}</small>}
                  </div>
                  <div className="num">
                    <UnitAmount value={e.amount} unit={e.unit} />
                    <small>{e.cny === null ? '折算待核' : cash(e.cny)}</small>
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
      </Panel>
      <Panel title="账户贡献" action={<Tag>{delta.accounts.length} 项</Tag>}>
        <div className="scrollList">
          {delta.accounts.map((p) => (
            <div className="pair" key={p.id}>
              <div>
                {p.name}
                <small>
                  {cash(p.from)} → {cash(p.to)}
                </small>
              </div>
              <b className={tone(p.delta)}>{cash(p.delta, 2, true)}</b>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}
export function History() {
  const { state, scope, open, go } = useBook()
  const list = state.reports.filter((s) => s.scope === scope),
    current = list.filter((s) => s.current)
  const [start, a] = useState(current[1]?.id || ''),
    [end, b] = useState(current[0]?.id || '')
  const [delta, update] = useState<Delta>(),
    [err, fail] = useState('')
  const [range, set] = useState('all'),
    [est, toggle] = useState(false),
    [versions, show] = useState(false)
  const opts = Object.fromEntries(list.map((s) => [s.id, reportLabel(s)]))
  const month = current.find((r) => r.kind === 'month')
  const prior = (offset: number) => {
    if (!month) return ''
    const base = new Date(month.on.slice(0, 7) + '-01T00:00:00Z')
    base.setUTCMonth(base.getUTCMonth() - offset)
    return base.toISOString().slice(0, 7)
  }
  const periods = month
    ? [
        ['环比', prior(1)],
        ['同比', prior(12)],
        ['年内变化', String(Number(month.on.slice(0, 4)) - 1) + '-12'],
      ]
    : []
  useEffect(() => {
    let live = true
    fail('')
    update(undefined)
    if (start && end && start !== end)
      api<Delta>('compare?start=' + start + '&end=' + end)
        .then((d) => live && update(d))
        .catch((e) => live && fail(errorText(e)))
    return () => {
      live = false
    }
  }, [start, end])
  const points = pointsOf(state, +range, false, est)
  return (
    <div className="stack">
      <Panel
        title="净资产趋势"
        action={<Tabs items={{ 6: '半年', 12: '一年', all: '全部' }} value={range} onChange={set} />}
      >
        <div className="row wrap spaced">
          <span className="small muted">已确认净资产 · 缺月留空</span>
          <label className="check">
            <input type="checkbox" checked={est} onChange={(e) => toggle(e.target.checked)} />
            叠加日终估算
          </label>
        </div>
        {points.length >= 2 ? (
          <div className="historyTrend">
            <Trend points={points} onSelect={(p) => p.id && open({ type: 'snapshot', id: p.id })} />
          </div>
        ) : (
          <Empty
            title={points.length ? '再确认一次盘点即可查看趋势' : '确认两次盘点后可查看趋势'}
            action={
              <button className="btn" onClick={() => go('review')}>
                去盘点
              </button>
            }
          />
        )}
      </Panel>
      {month && (
        <Panel title={'月报变化 · ' + month.on.slice(0, 7)} action={<Tag>最新确认版</Tag>}>
          <div className="periodGrid">
            {periods.map(([label, period]) => {
              const prev = current.find((r) => r.kind === 'month' && r.on.startsWith(period))
              const change = prev ? Number(month.net) - Number(prev.net) : 0
              return (
                <button
                  key={label}
                  disabled={!prev}
                  onClick={() => {
                    if (prev) {
                      a(prev.id)
                      b(month.id)
                    }
                  }}
                >
                  <span>{label}</span>
                  {prev ? (
                    <>
                      <strong className={tone(change)}>{cash(change, 2, true)}</strong>
                      <small>
                        较 {period}{' '}
                        {+prev.net > 0 ? ' · ' + ((100 * change) / +prev.net).toFixed(2) + '%' : ''}
                      </small>
                    </>
                  ) : (
                    <>
                      <strong>—</strong>
                      <small>缺少 {period} 月报</small>
                    </>
                  )}
                </button>
              )
            })}
          </div>
        </Panel>
      )}
      {list.length > 1 && (
        <>
          <section className="panel comparison">
            <h2>两期对比</h2>
            <Select name="期初版本" values={{ '': '选择期初', ...opts }} value={start} onChange={a} />
            <ArrowRight size={16} />
            <Select name="期末版本" values={{ '': '选择期末', ...opts }} value={end} onChange={b} />
          </section>
          {err && <Note warn>{err}</Note>}
          {start === end && <Note>请选择两个不同的版本。</Note>}
          {delta && <Changes delta={delta} />}
        </>
      )}
      <Panel
        title="已确认报表"
        action={
          <label className="check">
            <input type="checkbox" checked={versions} onChange={(e) => show(e.target.checked)} />
            包含旧版本
          </label>
        }
      >
        {!!list.length ? (
          <div className="tableScroll historyTable">
            <table>
              <thead>
                <tr>
                  <th className="date">日期</th>
                  <th>类型</th>
                  <th className="num">净资产</th>
                  <th className="num">账户数</th>
                  <th>说明</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(versions ? list : current).map((r) => (
                  <tr key={r.id} className="click" onClick={() => open({ type: 'snapshot', id: r.id })}>
                    <td className="date">
                      <button className="textBtn">{r.on}</button>
                    </td>
                    <td>
                      <Tag kind={r.current ? 'ok' : ''}>
                        {r.kind === 'month' ? '月报' : '时点'} v{r.version}
                      </Tag>
                      {r.review && <Tag kind="warn">早期有更新</Tag>}
                    </td>
                    <td className="num">
                      <b>{cash(r.net)}</b>
                    </td>
                    <td className="num">{r.count}</td>
                    <td>{r.reason || r.note || '—'}</td>
                    <td>
                      <ChevronRight size={15} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">暂结和草稿保存在财务盘点中。</p>
        )}
      </Panel>
    </div>
  )
}
// Print a paginated document separately. A masked PDF never contains hidden originals.
function PrintReport({ report: r, masked }: { report: Snapshot; masked: boolean }) {
  const protect = (s: string) => (masked ? '••••' : s)
  const symbols = [...new Set(r.lines.flatMap((p) => p.required))]
  return (
    <article className="printReport">
      <header>
        <div>
          <b>Worthline</b>
          <h1>
            {scopes[r.scope]} · {reportLabel(r)}
          </h1>
        </div>
        <div>
          {masked ? '脱敏副本' : '完整副本'}
          <br />
          确认于 {time(r.created)} · 北京时间
        </div>
      </header>
      <section>
        {[
          ['净资产', r.net],
          ['总资产', r.assets],
          ['总负债', r.debts],
          ['自由现金', r.cash],
        ].map(([name, n]) => (
          <div key={name}>
            <small>{name}</small>
            <b>{protect(cash(n))}</b>
          </div>
        ))}
      </section>
      {!masked && r.note && <p>本期说明　{r.note}</p>}
      {!masked && r.reason && <p>修订原因　{r.reason}</p>}
      <h2>持仓与负债 · {r.count} 项</h2>
      <table>
        <thead>
          <tr>
            <th style={{ width: '21%' }}>账户</th>
            <th>分类</th>
            <th style={{ width: '20%' }}>原值 / 数量</th>
            <th style={{ width: '17%' }}>折合人民币</th>
            <th style={{ width: '14%' }}>核对日</th>
            <th>来源或依据</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((p, i) => (
            <tr key={p.id}>
              <td>{masked ? '账户 ' + (i + 1) : p.name}</td>
              <td>{p.category}</td>
              <td>
                {protect(qty(p.value))} {p.unit}
              </td>
              <td>{protect(cash((p.sign === -1 ? '-' : '') + p.cny))}</td>
              <td className="date">
                <time>{p.checked}</time>
              </td>
              <td>{protect(p.basis || p.source || '手填')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {symbols.length > 0 && (
        <>
          <h2>折算依据</h2>
          <table>
            <thead>
              <tr>
                <th>品种</th>
                <th>报价</th>
                <th>来源</th>
                <th>报价时间</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {symbols.map((s) => {
                const q = r.prices[s]
                return (
                  q && (
                    <tr key={s}>
                      <td>
                        {s}/{q.unit}
                      </td>
                      <td>{protect(q.price)}</td>
                      <td>{q.source}</td>
                      <td>{quoted(q)}</td>
                      <td>{q.stale ? '已接受延迟报价' : q.historical ? '历史参考' : '确认时采用'}</td>
                    </tr>
                  )
                )
              })}
            </tbody>
          </table>
        </>
      )}
      <footer>
        Worthline · {r.on} · v{r.version}　负债按负数列示，合计使用未舍入的明细计算。
      </footer>
    </article>
  )
}
export function SnapshotDialog({ id }: { id: string }) {
  const { open, go } = useBook()
  const [snap, set] = useState<Snapshot>(),
    [err, fail] = useState(''),
    [tab, select] = useState('lines')
  const [masked, mask] = useState(true)
  useEffect(() => {
    api<Snapshot>('snapshot/' + id)
      .then(set)
      .catch((e) => fail(errorText(e)))
  }, [id])
  return (
    <Dialog
      large
      title={snap ? reportLabel(snap) : '已确认报表'}
      desc={snap ? scopes[snap.scope] + ' · 确认于 ' + time(snap.created) : ''}
    >
      {err ? (
        <Note warn>{err}</Note>
      ) : !snap ? (
        <Loading />
      ) : (
        <div className="stack compact snapshot">
          {createPortal(<PrintReport report={snap} masked={masked} />, document.body)}
          <div className="valueBox">
            <small>已确认净资产</small>
            <h2 className="sensitive">{cash(snap.net)}</h2>
            <p className="sensitive">
              资产 {cash(snap.assets)}　负债 {cash(snap.debts)}　自由现金 {cash(snap.cash)}
            </p>
          </div>
          {!!snap.evidence?.length && (
            <details>
              <summary>本期凭证 · {snap.evidence.length} 份</summary>
              <EvidenceList items={snap.evidence} />
            </details>
          )}
          {snap.note && <div className="sensitive">本期说明 · {snap.note}</div>}
          {snap.reason && <div className="sensitive">修订原因 · {snap.reason}</div>}
          <div className="noPrint">
            <Tabs
              value={tab}
              onChange={select}
              items={{ lines: '持仓明细', quotes: '行情证据', changes: '核对差异' }}
            />
          </div>
          <div className={'tableScroll snapshotTable ' + (tab === 'lines' ? '' : 'printOnly')}>
            <table>
              <thead>
                <tr>
                  <th>账户</th>
                  <th>分类</th>
                  <th className="num">原值 / 数量</th>
                  <th className="num">折合人民币</th>
                  <th className="date">核对日</th>
                  <th>来源或依据</th>
                </tr>
              </thead>
              <tbody>
                {snap.lines.map((p) => (
                  <tr key={p.id}>
                    <td className="sensitive">{p.name}</td>
                    <td>{p.category}</td>
                    <td className="sensitive num">
                      <UnitAmount value={p.value} unit={p.unit} />
                    </td>
                    <td className="sensitive num">{cash(p.sign * Number(p.cny))}</td>
                    <td>{p.checked}</td>
                    <td className="sensitive">{p.source || p.basis || '手填'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {tab === 'quotes' && (
            <div>
              {Object.values(snap.prices).map((q) => (
                <div key={q.symbol} className="pair">
                  <div>
                    {q.symbol}/{q.unit} · {q.source}
                    <small className="sensitive">{q.path}</small>
                  </div>
                  <div className="num">
                    <b className="sensitive">{q.price}</b>
                    <small>{quoted(q)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tab === 'changes' && (
            <div>
              {snap.diff.map((r) => (
                <div key={r.position} className="pair sensitive">
                  <div>
                    {snap.lines.find((p) => p.id === r.position)?.name}
                    <small>参考值 {r.expected}</small>
                  </div>
                  <b>{qty(r.delta)}</b>
                </div>
              ))}
            </div>
          )}
          <div className="actions noPrint">
            <button className="link" onClick={() => go('review', snap.on, snap.kind)}>
              创建修订
            </button>
            <span className="grow" />
            <label className="check">
              <input type="checkbox" checked={masked} onChange={(e) => mask(e.target.checked)} />
              脱敏打印
            </label>
            <button
              className="btn"
              onClick={() => {
                if (masked || window.confirm('将打印完整金额和账户名称。请确认打印机或 PDF 的保存位置。'))
                  window.print()
              }}
            >
              <Printer size={16} />
              打印 / PDF
            </button>
            <button className="btn primary" onClick={() => open({ type: 'export', id })}>
              <Download size={16} />
              导出
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
