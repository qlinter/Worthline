import { cash, qty, percentText } from './amounts'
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
  reportBookName,
  balance,
} from './shared'
import type { Delta, Report, Snapshot } from './types'
import { pointsOf } from './Overview'
import { Trend } from './Charts'

import { EvidenceList } from './Evidence'

function reportLabel(r: Report) {
  return r.on + ' · ' + (r.kind === 'month' ? '月报' : '时点') + ' v' + r.version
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
function ChangeSources({ delta }: { delta: Delta }) {
  const max = Math.max(1, ...Object.values(delta.parts).map((v) => Math.abs(+v)))
  return (
    <Panel title="变化来源" action={<b className={tone(delta.total)}>{cash(delta.total, true)}</b>}>
      <div className="moves attribution">
        {Object.entries(delta.parts).map(([k, v]) => (
          <div key={k}>
            <span>{captions[k]}</span>
            <span className="meter">
              <i className={+v < 0 ? 'down' : ''} style={{ width: (100 * Math.abs(+v)) / max + '%' }} />
            </span>
            <b className={tone(v)}>{cash(v, true)}</b>
          </div>
        ))}
      </div>
      {+delta.rounding !== 0 && <small>显示尾差 {cash(delta.rounding)}</small>}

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
  )
}
function AccountContributions({ delta }: { delta: Delta }) {
  return (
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
            <b className={tone(p.delta)}>{cash(p.delta, true)}</b>
          </div>
        ))}
      </div>
    </Panel>
  )
}
export function History() {
  const { state, scope, open } = useBook()
  const list = state.reports.filter((s) => s.scope === scope),
    current = list.filter((s) => s.current)
  const [start, a] = useState(current[1]?.id || ''),
    [end, b] = useState(current[0]?.id || '')
  const { data: delta, error: err } = useResource<Delta>(
    start && end && start !== end ? 'compare?start=' + start + '&end=' + end : null,
  )
  const [range, set] = useState('all'),
    [est, toggle] = useState(false),
    [versions, show] = useState(false)
  const opts = Object.fromEntries(list.map((s) => [s.id, reportLabel(s)]))
  const month = current.find((r) => r.kind === 'month')
  const prior = (offset: number) => (month ? monthEnd(month.on, offset).slice(0, 7) : '')
  const periods = month
    ? [
        ['环比', prior(1)],
        ['同比', prior(12)],
        ['年内变化', String(Number(month.on.slice(0, 4)) - 1) + '-12'],
      ]
    : []

  const points = pointsOf(state, +range, false, est)
  return (
    <PageLayout page="history">
      <Module id="trend" label="净资产趋势">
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
            <Empty title="暂无足够的历史数据" />
          )}
        </Panel>
      </Module>
      {month && (
        <Module id="monthly" label="月报变化">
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
                        <strong className={tone(change)}>{cash(change, true)}</strong>
                        <small>
                          较 {period} {+prev.net > 0 ? ' · ' + percentText((100 * change) / +prev.net) : ''}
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
        </Module>
      )}
      {list.length > 1 && (
        <Module id="comparison" label="两期对比">
          <section className="panel comparison">
            <h2>两期对比</h2>
            <Select name="期初版本" values={{ '': '选择期初', ...opts }} value={start} onChange={a} />
            <ArrowRight size={16} />
            <Select name="期末版本" values={{ '': '选择期末', ...opts }} value={end} onChange={b} />
          </section>
          {err && <Note warn>{err}</Note>}
          {start === end && <Note>请选择两个不同的版本。</Note>}
        </Module>
      )}
      {delta && (
        <Module id="sources" pair="changes" label="变化来源">
          <ChangeSources delta={delta} />
        </Module>
      )}
      {delta && (
        <Module id="accounts" pair="changes" label="账户贡献">
          <AccountContributions delta={delta} />
        </Module>
      )}
      <Module id="reports" label="已确认报表">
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
            <p className="muted">暂无月报</p>
          )}
        </Panel>
      </Module>
    </PageLayout>
  )
}
// A separate print document keeps the masked version free of hidden originals.
function HoldingsTable({ lines, mode }: { lines: Snapshot['lines']; mode: 'screen' | 'masked' | 'full' }) {
  const screen = mode === 'screen'
  const masked = mode === 'masked'
  const width = (percent: number) => (screen ? undefined : { width: percent + '%' })
  return (
    <table>
      <thead>
        <tr>
          <th style={width(21)}>账户</th>
          <th>分类</th>
          <th className="num" style={width(20)}>
            原值 / 数量
          </th>
          <th className="num" style={width(17)}>
            折合人民币
          </th>
          <th className="date" style={width(14)}>
            核对日
          </th>
          <th>来源或依据</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((p, i) => (
          <tr key={p.id}>
            <td>{masked ? '账户 ' + (i + 1) : p.name}</td>
            <td>{masked ? p.category : p.categoryLabel || p.category}</td>
            <td className="num">
              {screen ? (
                <UnitAmount value={p.value} unit={p.unit} />
              ) : (
                (masked ? '••••' : balance(p.value, p.unit)) + ' ' + p.unit
              )}
            </td>
            <td className="num">{masked ? '••••' : signedCash(p)}</td>
            <td className={screen ? undefined : 'date'}>
              <time>{p.checked}</time>
            </td>
            <td>{masked ? '••••' : (screen ? p.source || p.basis : p.basis || p.source) || '手填'}</td>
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
      <HoldingsTable lines={r.lines} mode={masked ? 'masked' : 'full'} />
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
                      <td>{protect(qty(q.price, 2))}</td>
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
  const { open } = useBook()
  const { data: snap, error: err } = useResource<Snapshot>('snapshot/' + id)
  const [tab, select] = useState('lines')
  const [masked, mask] = useState(true)
  const holdings = tab === 'changes' && snap ? new Map(snap.lines.map((p) => [p.id, p])) : undefined
  return (
    <Dialog
      large
      title={snap ? reportLabel(snap) : '已确认报表'}
      desc={snap ? reportBookName(snap) + ' · 确认于 ' + time(snap.created) : ''}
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
            <h2>{cash(snap.net)}</h2>
            <p>
              资产 {cash(snap.assets)}　负债 {cash(snap.debts)}　自由现金 {cash(snap.cash)}
            </p>
          </div>
          {!!snap.evidence?.length && (
            <details>
              <summary>本期凭证 · {snap.evidence.length} 份</summary>
              <EvidenceList items={snap.evidence} />
            </details>
          )}
          {snap.note && <div>本期说明 · {snap.note}</div>}
          {snap.reason && <div>修订原因 · {snap.reason}</div>}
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
                    {q.symbol}/{q.unit} · {q.source}
                    <small>{q.path}</small>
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
                        参考值 {balance(r.expected, unit)} {unit}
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
