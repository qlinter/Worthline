import { countLabel, notice, tx } from './i18n'
import { cash, qty, percentText, sumValues } from './amounts'
import { useAnalysis, type AmountParts } from './analysis'
import {
  Series,
  Drift,
  Windows,
  TargetAllocation,
  TimelineRange,
  inRange,
  type TimelineData,
} from './HistoryTrends'
import { createPortal } from 'react-dom'
import { Module, PageLayout } from './PageLayout'
import { useState } from 'react'
import { ArrowRight, ChevronRight, Download, Printer } from 'lucide-react'
import { useResource } from './useResource'
import {
  Tag,
  Panel,
  Note,
  Select,
  Dialog,
  Loading,
  Empty,
  Tabs,
  useBook,
  UnitAmount,
  signedCash,
  time,
  tone,
  quoted,
  monthEnd,
  balance,
} from './shared'
import type { Delta, Snapshot } from './types'
import { pointsOf, sameCoverage, reportBookName, reportLabel, reportOptions } from './reports'
import { Trend } from './Charts'

import { EvidenceList } from './Evidence'

const captions: Record<string, string> = {
  flow: '外部净收支与费用',
  earnings: '分红与利息',
  market: '市场价格',
  fx: '汇兑影响',
  manual: '人工重估',
  scope: '范围与划拨',
  unexplained: '待解释差额',
}
function ChangeSources({ delta }: { delta: Attribution }) {
  let cursor = 0
  const steps = Object.entries(delta.parts).map(([key, v]) => {
    const start = cursor
    cursor += Number(v)
    return { key, value: v, start, end: cursor }
  })
  const min = Math.min(0, ...steps.map((p) => p.end)),
    span = Math.max(0.01, Math.max(0, ...steps.map((p) => p.end)) - min)
  const position = (n: number) => (100 * (n - min)) / span + '%'
  return (
    <Panel title={tx('变化来源')} action={<b className={tone(delta.total)}>{cash(delta.total, true)}</b>}>
      {delta.changed && <Note warn>{tx('合并范围已变化或早期范围未知，请结合范围调整核对。')}</Note>}
      <div className="waterfall attribution">
        <div>
          <b>{tx('期初净资产')}</b>
          <span>
            <i style={{ left: position(0) }} />
          </span>
          <b>{cash(delta.start)}</b>
        </div>
        {steps.map((p) => (
          <div key={p.key}>
            <span>{tx(captions[p.key])}</span>
            <span>
              <em
                className={+p.value < 0 ? 'down' : ''}
                style={{
                  left: position(Math.min(p.start, p.end)),
                  width: (100 * Math.abs(+p.value)) / span + '%',
                }}
              />
              <i style={{ left: position(p.end) }} />
            </span>
            <b className={tone(p.value)}>{cash(p.value, true)}</b>
          </div>
        ))}
        <div>
          <b>{tx('期末净资产')}</b>
          <span>
            <i style={{ left: position(cursor) }} />
          </span>
          <b>{cash(delta.end)}</b>
        </div>
      </div>
      <small>{tx('按期初净资产为起点累计。净资产变化包含资金进出，不等于投资收益。')}</small>
      {+delta.rounding !== 0 && (
        <small>
          {tx('显示尾差')} {cash(delta.rounding)}
        </small>
      )}

      {!!delta.events.length && (
        <details>
          <summary>
            {tx('旧版关联流水 ·')} {delta.events.length} {countLabel(delta.events.length, '笔')}
          </summary>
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
                      .map((k) => delta.accounts.find((p) => p.id === k)?.name || tx('范围外'))
                      .join(' → ')}
                  </small>
                  {e.note && <small>{e.note}</small>}
                </div>
                <div className="num">
                  <UnitAmount value={e.amount} unit={e.unit} />
                  <small>{e.cny === null ? tx('折算待核') : cash(e.cny)}</small>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </Panel>
  )
}
type Attribution = Delta & {
  start: string
  end: string
  changed: boolean
  categories: (AmountParts & { name: string; key: string })[]
  currencies: (AmountParts & { name: string; key: string })[]
  movements: (Delta['accounts'][number] & { movement: string })[]
  journal: {
    start: string
    increase: string
    decrease: string
    internal: string
    net: string
    remaining: string
    groups: { type: string; direction: string; amount: string; count: number }[]
  } | null
}

function ContributionRanks({ delta }: { delta: Attribution }) {
  const [mode, choose] = useState('accounts')
  const labels: Record<string, string> = {
    added: '新增',
    closed: '关闭',
    in: '转入范围',
    out: '转出范围',
    moved: '跨账本或划拨',
    unit: '更正单位',
  }
  const rows = mode === 'fx' ? delta.currencies : delta.categories
  const accounts = new Map(delta.accounts.map((p) => [p.id, p.name]))
  return (
    <Panel
      title={tx('贡献排名')}
      action={
        <Tabs
          items={{ accounts: '账户', category: '分类', fx: '汇率', movements: '范围调整' }}
          value={mode}
          onChange={choose}
        />
      }
    >
      <div className="scrollList">
        {mode === 'accounts' || mode === 'movements' ? (
          <>
            {(mode === 'accounts' ? delta.accounts : delta.movements).map((p) => (
              <div className="pair" key={p.id}>
                <div>
                  {p.name} {p.movement && <Tag>{tx(labels[p.movement])}</Tag>}
                  <small>
                    {cash(p.from)} → {cash(p.to)}
                  </small>
                </div>
                <b className={tone(p.delta)}>{cash(p.delta, true)}</b>
              </div>
            ))}
            {mode === 'movements' && !delta.movements.length && <Empty title={tx('本期无范围调整')} />}
          </>
        ) : (
          <>
            {rows.map((r, i) => (
              <details key={i} className="contributionDetails">
                <summary>
                  {r.name === r.key ? tx(r.name) : r.name}
                  <b className={tone(r.amount)}>{cash(r.amount, true)}</b>
                </summary>
                {Object.entries(r.parts).map(([key, amount]) => (
                  <div key={key} className="pair">
                    <span>{accounts.get(key)}</span>
                    <b>{cash(amount, true)}</b>
                  </div>
                ))}
              </details>
            ))}
            {!rows.length && <Empty title={tx('本期无对应变化')} />}
          </>
        )}
      </div>
      {mode === 'movements' && <small>{tx('列出发生调整的账户及其净变化，与其他排名不相加。')}</small>}
    </Panel>
  )
}

function Journal({ delta }: { delta: Attribution }) {
  const { go } = useBook()
  const j = delta.journal
  return (
    <Panel
      title={tx('重大变动核对')}
      action={
        <button className="link" onClick={() => go('activity')}>
          {tx('查看变动')}
          <ChevronRight size={14} />
        </button>
      }
    >
      {!j ? (
        <small>{tx('需要两个不同日期、合并范围一致的报表。')}</small>
      ) : (
        <>
          <div className="analysisStats">
            <div>
              <small>{tx('待解释差额')}</small>
              <strong>{cash(delta.parts.unexplained, true)}</strong>
            </div>
            <div>
              <small>{tx('区间已记净变动')}</small>
              <strong>{cash(j.net, true)}</strong>
            </div>
            <div>
              <small>{tx('相减后供核对')}</small>
              <strong>{cash(j.remaining, true)}</strong>
            </div>
          </div>
          {j.groups.map((r, i) => (
            <div className="pair" key={i}>
              <span>
                {tx(r.type)} · {tx(r.direction)} · {r.count} {countLabel(r.count, '笔')}
              </span>
              <b>{cash(r.amount)}</b>
            </div>
          ))}
          <small>
            {tx('从')} {j.start} {tx('起独立汇总。重大变动可能与已归因项目重叠，不改变报表或待解释差额。')}
          </small>
        </>
      )}
    </Panel>
  )
}

export function History() {
  const { state, scope, open } = useBook()
  const [tab, switchTab] = useState('trend')
  const list = state.reports.filter((s) => s.scope === scope),
    current = list.filter((s) => s.current)
  const monthly = current.filter((r) => r.kind === 'month' && monthEnd(r.on) === r.on)
  const pair = monthly.length >= 2 ? monthly : current
  const [start, a] = useState(pair[1]?.id || ''),
    [end, b] = useState(pair[0]?.id || '')
  const { data: delta, error: err } = useAnalysis<Attribution>(
    tab === 'attribution' && start && end && start !== end ? { mode: 'attribution', start, end } : null,
  )
  const { data: history, error } = useAnalysis<TimelineData>(tab === 'trend' ? { mode: 'timeline' } : null)
  const [range, set] = useState('all'),
    [est, toggle] = useState(false),
    [versions, show] = useState(false)
  const opts = reportOptions(list)
  const month = monthly[0]
  const prior = (n: number) => (month ? monthEnd(month.on, n).slice(0, 7) : '')
  const periods = month
    ? [
        ['环比', prior(1)],
        ['同比', prior(12)],
        ['年内变化', String(Number(month.on.slice(0, 4)) - 1) + '-12'],
      ]
    : []
  const points = pointsOf(state, +range, false, est)
  const shown = inRange(history?.points ?? [], state.today, range)
  return (
    <div className="stack historyPage">
      <div className="analysisTabs">
        <Tabs
          items={{ trend: '资产趋势', attribution: '变化归因', reports: '历史报表' }}
          value={tab}
          onChange={switchTab}
        />
      </div>
      {tab === 'trend' ? (
        <PageLayout key={tab} page="history">
          <Module id="trend" label={tx('净资产趋势')}>
            <Panel title={tx('净资产趋势')} action={<TimelineRange value={range} change={set} />}>
              <div className="row wrap spaced">
                <span className="small muted">{tx('已确认净资产 · 缺月留空')}</span>
                <label className="check">
                  <input type="checkbox" checked={est} onChange={(e) => toggle(e.target.checked)} />
                  {tx('叠加日终估算')}
                </label>
              </div>
              {points.length >= 2 ? (
                <div className="historyTrend">
                  <Trend points={points} onSelect={(p) => p.id && open({ type: 'snapshot', id: p.id })} />
                </div>
              ) : (
                <Empty title={tx('暂无足够的历史数据')} />
              )}
            </Panel>
          </Module>
          {month && (
            <Module id="monthly" label={tx('月报变化')}>
              <Panel
                title={tx('月报变化 · {0}', month.on.slice(0, 7))}
                action={<Tag>{tx('最新确认版')}</Tag>}
              >
                <div className="periodGrid">
                  {periods.map(([label, period]) => {
                    const prev = monthly.find((r) => r.on.startsWith(period))
                    const comparable = prev && sameCoverage(prev, month.members)
                    const change = comparable
                      ? sumValues([month.net, prev.net.startsWith('-') ? prev.net.slice(1) : '-' + prev.net])
                      : 0
                    return (
                      <button
                        key={label}
                        disabled={!prev}
                        onClick={() => {
                          if (prev) {
                            a(prev.id)
                            b(month.id)
                            switchTab('attribution')
                          }
                        }}
                      >
                        <span>{tx(label)}</span>
                        {prev && !comparable ? (
                          <>
                            <strong>—</strong>
                            <small>
                              {tx('合并范围不同或未知')} · {tx('查看变化归因')}
                            </small>
                          </>
                        ) : prev ? (
                          <>
                            <strong className={tone(change)}>{cash(change, true)}</strong>
                            <small>
                              {tx('较')} {period}{' '}
                              {+prev.net > 0 ? ' · ' + percentText((100 * +change) / +prev.net) : ''}
                            </small>
                          </>
                        ) : (
                          <>
                            <strong>—</strong>
                            <small>
                              {tx('缺少')} {period} {tx('月报')}
                            </small>
                          </>
                        )}
                      </button>
                    )
                  })}
                </div>
              </Panel>
            </Module>
          )}

          <Module id="series" label={tx('月末资产与流动性')}>
            {history ? <Series points={shown} /> : <Loading error={error} />}
          </Module>
          <Module id="drift" label={tx('配置变化')}>
            {history && <Drift points={shown} />}
          </Module>
          <Module id="targets" label={tx('目标资产配置')}>
            <TargetAllocation />
          </Module>
          <Module id="rolling" label={tx('滚动与年度复盘')}>
            {history && <Windows history={history} />}
          </Module>
        </PageLayout>
      ) : tab === 'attribution' ? (
        <PageLayout key={tab} page="history.attribution">
          {list.length > 1 && (
            <Module id="comparison" label={tx('两期对比')}>
              <section className="panel comparison">
                <h2>{tx('两期对比')}</h2>
                <Select
                  name={tx('期初版本')}
                  values={{ '': tx('选择期初'), ...opts }}
                  value={start}
                  onChange={a}
                />
                <ArrowRight size={16} />
                <Select
                  name={tx('期末版本')}
                  values={{ '': tx('选择期末'), ...opts }}
                  value={end}
                  onChange={b}
                />
              </section>
              {err && <Note warn>{err}</Note>}
              {start === end && <Note>{tx('请选择两个不同的版本。')}</Note>}
            </Module>
          )}

          {list.length < 2 && (
            <Module id="empty" label={tx('两期对比')}>
              <section className="panel">
                <Empty title={tx('需要两份报表才能对比')} />
              </section>
            </Module>
          )}
          {delta && (
            <Module id="sources" label={tx('变化来源')}>
              <ChangeSources delta={delta} />
            </Module>
          )}
          {delta && (
            <Module id="accounts" label={tx('贡献排名')}>
              <ContributionRanks delta={delta} />
            </Module>
          )}
          {delta && (
            <Module id="journal" label={tx('重大变动核对')}>
              <Journal delta={delta} />
            </Module>
          )}
        </PageLayout>
      ) : (
        <PageLayout key={tab} page="history">
          <Module id="reports" label={tx('已确认报表')}>
            <Panel
              title={tx('已确认报表')}
              action={
                <label className="check">
                  <input type="checkbox" checked={versions} onChange={(e) => show(e.target.checked)} />
                  {tx('包含旧版本')}
                </label>
              }
            >
              {!!list.length ? (
                <div className="tableScroll historyTable">
                  <table>
                    <thead>
                      <tr>
                        <th className="date">{tx('日期')}</th>
                        <th>{tx('类型')}</th>
                        <th className="num">{tx('净资产')}</th>
                        <th className="num">{tx('账户数')}</th>
                        <th>{tx('说明')}</th>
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
                              {r.kind === 'month' ? tx('月报') : tx('时点')} v{r.version}
                            </Tag>
                            {r.review && <Tag kind="warn">{tx('早期有更新')}</Tag>}
                          </td>
                          <td className="num">
                            <b>{cash(r.net)}</b>
                          </td>
                          <td className="num" data-unit={countLabel(r.count, '个账户')}>
                            {r.count}
                          </td>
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
                <p className="muted">{tx('暂无月报')}</p>
              )}
            </Panel>
          </Module>
        </PageLayout>
      )}
    </div>
  )
}

// A separate print document keeps the masked version free of hidden originals.
function HoldingsTable({ lines, mode }: { lines: Snapshot['lines']; mode: 'screen' | 'masked' | 'full' }) {
  const { state } = useBook()
  const screen = mode === 'screen'
  const masked = mode === 'masked'
  const width = (percent: number) => (screen ? undefined : { width: percent + '%' })
  return (
    <table>
      <thead>
        <tr>
          <th style={width(21)}>{tx('账户')}</th>
          <th>{tx('分类')}</th>
          <th className="num" style={width(20)}>
            {tx('原值 / 数量')}
          </th>
          <th className="num" style={width(17)}>
            {tx('折合人民币')}
          </th>
          <th className="date" style={width(14)}>
            {tx('核对日')}
          </th>
          <th>{tx('来源或依据')}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((p, i) => (
          <tr key={p.id}>
            <td>{masked ? tx('账户 {0}', i + 1) : p.name}</td>
            <td>{masked ? tx(p.category) : p.categoryLabel || tx(p.category)}</td>
            <td className="num" data-label={tx('原币余额 / 数量')}>
              {screen ? (
                <UnitAmount value={p.value} unit={p.unit} />
              ) : (
                (masked ? '••••' : balance(state, p.value, p.unit)) + ' ' + p.unit
              )}
            </td>
            <td className="num" data-label={tx('折合人民币')}>
              {masked ? '••••' : signedCash(p)}
            </td>
            <td className={screen ? undefined : 'date'} data-label={tx('核对日')}>
              <time>{p.checked}</time>
            </td>
            <td data-label={tx('来源或依据')}>
              {masked
                ? '••••'
                : (screen ? notice(p.source) || p.basis : p.basis || notice(p.source)) || tx('手填')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function PrintReport({ report: r, masked }: { report: Snapshot; masked: boolean }) {
  const protect = (s: string) => (masked ? '••••' : s)
  const symbols = [...new Set(r.lines.flatMap((p) => p.required))]
  return (
    <article className="printReport">
      <header>
        <div>
          <b>Worthline</b>
          <h1>
            {reportBookName(r, { masked })} · {reportLabel(r)}
          </h1>
        </div>
        <div>
          {masked ? tx('脱敏副本') : tx('完整副本')}
          <br />
          {tx('确认于')} {time(r.created)} {tx('· 北京时间')}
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
            <small>{tx(name)}</small>
            <b>{protect(cash(n))}</b>
          </div>
        ))}
      </section>
      {!masked && r.note && (
        <p>
          {tx('本期说明')}　{r.note}
        </p>
      )}
      {!masked && r.reason && (
        <p>
          {tx('修订原因')}　{r.reason}
        </p>
      )}
      <h2>
        {tx('持仓与负债 ·')} {r.count} {countLabel(r.count, '项')}
      </h2>
      <HoldingsTable lines={r.lines} mode={masked ? 'masked' : 'full'} />
      {symbols.length > 0 && (
        <>
          <h2>{tx('折算依据')}</h2>
          <table>
            <thead>
              <tr>
                <th>{tx('品种')}</th>
                <th>{tx('报价')}</th>
                <th>{tx('来源')}</th>
                <th>{tx('报价时间')}</th>
                <th>{tx('状态')}</th>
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
                      <td>{protect(qty(q.price, 2))}</td>
                      <td>{tx(q.source)}</td>
                      <td>{quoted(q)}</td>
                      <td>
                        {q.stale ? tx('已接受延迟报价') : q.historical ? tx('历史参考') : tx('确认时采用')}
                      </td>
                    </tr>
                  )
                )
              })}
            </tbody>
          </table>
        </>
      )}
      <footer>
        Worthline · {r.on} · v{r.version}　{tx('负债按负数列示，合计使用未舍入的明细计算。')}
      </footer>
    </article>
  )
}
export function SnapshotDialog({ id }: { id: string }) {
  const { open, state } = useBook()
  const { data: snap, error: err } = useResource<Snapshot>('snapshot/' + id)
  const [tab, select] = useState('lines')
  const [masked, mask] = useState(true)
  const holdings = tab === 'changes' && snap ? new Map(snap.lines.map((p) => [p.id, p])) : undefined
  return (
    <Dialog
      large
      title={snap ? reportLabel(snap) : tx('已确认报表')}
      desc={snap ? tx('{0} · 确认于 {1}', reportBookName(snap), time(snap.created)) : ''}
    >
      {err ? (
        <Note warn>{err}</Note>
      ) : !snap ? (
        <Loading />
      ) : (
        <div className="stack compact snapshot">
          {createPortal(<PrintReport report={snap} masked={masked} />, document.body)}
          <div className="valueBox">
            <small>{tx('已确认净资产')}</small>
            <h2>{cash(snap.net)}</h2>
            <p>
              {tx('资产')} {cash(snap.assets)}　{tx('负债')} {cash(snap.debts)}　{tx('自由现金')}{' '}
              {cash(snap.cash)}
            </p>
          </div>
          {!!snap.evidence?.length && (
            <details>
              <summary>
                {tx('本期凭证 ·')} {snap.evidence.length} {tx('份')}
              </summary>
              <EvidenceList items={snap.evidence} />
            </details>
          )}
          {snap.note && (
            <div>
              {tx('本期说明 ·')} {snap.note}
            </div>
          )}
          {snap.reason && (
            <div>
              {tx('修订原因 ·')} {snap.reason}
            </div>
          )}
          <div>
            <Tabs
              value={tab}
              onChange={select}
              items={{ lines: '持仓明细', quotes: '行情证据', changes: '核对差异' }}
            />
          </div>
          {tab === 'lines' && (
            <div className="tableScroll snapshotTable">
              <HoldingsTable lines={snap.lines} mode="screen" />
            </div>
          )}
          {tab === 'quotes' && (
            <div>
              {Object.values(snap.prices).map((q) => (
                <div key={q.symbol} className="pair">
                  <div>
                    {q.symbol}/{q.unit} · {tx(q.source)}
                    <small>{q.kind === 'manual' ? q.path : notice(q.path)}</small>
                  </div>
                  <div className="num">
                    <b>{qty(q.price, 2)}</b>
                    <small>{quoted(q)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tab === 'changes' && (
            <div>
              {snap.diff.map((r) => {
                const line = holdings?.get(r.position)
                const unit = line?.unit ?? ''
                return (
                  <div key={r.position} className="pair">
                    <div>
                      {line?.name}
                      <small>
                        {tx('参考值')} {balance(state, r.expected, unit)} {unit}
                      </small>
                    </div>
                    <b>
                      <UnitAmount value={r.delta} unit={unit} />
                    </b>
                  </div>
                )
              })}
            </div>
          )}
          <div className="actions">
            <span className="grow" />
            <label className="check">
              <input type="checkbox" checked={masked} onChange={(e) => mask(e.target.checked)} />
              {tx('脱敏打印')}
            </label>
            <button
              className="btn"
              onClick={() => {
                if (masked || window.confirm(tx('将打印完整金额和账户名称。请确认打印机或 PDF 的保存位置。')))
                  window.print()
              }}
            >
              <Printer size={16} />
              {tx('打印 / PDF')}
            </button>
            <button className="btn primary" onClick={() => open({ type: 'export', id })}>
              <Download size={16} />
              {tx('导出')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
