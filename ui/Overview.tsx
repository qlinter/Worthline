import { useState } from 'react'
import {
  ArrowDownRight,
  Layers,
  ArrowLeftRight,
  ArrowUpRight,
  FileSpreadsheet,
  Landmark,
  Plus,
  Scale,
  Wallet,
} from 'lucide-react'
import {
  Panel,
  Tag,
  Tabs,
  More,
  Secret,
  useBook,
  cash,
  fmt,
  tone,
  quoted,
  Empty,
  Note,
  shortDate,
  qty,
} from './shared'
import { Trend, Donut, palette, Point } from './Charts'
import { CashSummary } from './Insights'
import { BackupReminder } from './BackupReminder'
import type { View, State } from './types'

export function Metrics({ view }: { view: View }) {
  const [all, toggle] = useState(false)
  const label = view.missing.length
    ? '已覆盖净资产'
    : view.scope === 'family' && view.pendingOwners.length
      ? '试算净资产'
      : '净资产'
  const nonempty = view.count > 0
  const amounts = [
    [label, view.net, Layers, 'net'],
    ['总资产', view.assets, Landmark, 'assets'],
    ['总负债', view.debts, Scale, 'debt'],
    [all ? '含专项现金' : '自由现金', all ? view.allCash : view.cash, Wallet, 'available'],
  ] as const
  const maxDigits = Math.max(...amounts.map(([, value]) => String(value).split('.')[0].length))
  return (
    <div className="metricRow" data-length={maxDigits > 11 ? 'extra' : maxDigits > 8 ? 'long' : 'normal'}>
      {amounts.map(([name, value, Icon, kind]) => (
        <div className={'metric ' + kind} key={kind}>
          <div className="metricLabel">
            <Icon size={16} aria-hidden />
            {name}
            {!!view.missing.length && kind !== 'net' && <span className="partial">· 部分</span>}
            {kind === 'net' && <small>CNY</small>}
            {kind === 'available' && view.cash !== view.allCash && (
              <button
                className="cashMode"
                title={all ? '切换到自由现金，净资产不变' : '计入专项现金，仅切换现金口径，净资产不变'}
                aria-label={all ? '仅看自由现金' : '含专项现金'}
                aria-pressed={all}
                onClick={() => toggle(!all)}
              >
                <ArrowLeftRight />
                {all ? (
                  <>
                    <span className="fullLabel">仅看自由现金</span>
                    <span className="shortLabel">仅自由</span>
                  </>
                ) : (
                  '含专项'
                )}
              </button>
            )}
          </div>
          <b className={kind === 'net' ? 'bigNet' : 'summaryValue'}>
            <Secret>{nonempty ? cash(value) : '¥ —'}</Secret>
          </b>
        </div>
      ))}
    </div>
  )
}
export function pointsOf(state: State, months = 0, includeCurrent = false, estimates = false) {
  const v = state.current
  const map = new Map<string, Point>()
  const month = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))
  if (estimates)
    for (const e of state.estimates)
      if (e.scope === v.scope) map.set(e.on, { date: e.on, value: +e.net, estimated: true })
  for (const r of state.reports)
    if (
      r.current &&
      r.scope === v.scope &&
      (!map.has(r.on) || r.kind === 'month' || map.get(r.on)?.estimated)
    )
      map.set(r.on, { date: r.on, value: +r.net, id: r.id })
  const filtered = Array.from(map.values())
    .filter((p) => !months || month(v.on) - month(p.date) < months)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (
    includeCurrent &&
    !v.missing.length &&
    !(v.scope === 'family' && v.pendingOwners.length) &&
    !map.has(v.on)
  )
    filtered.push({ date: v.on, value: +v.net, current: true })
  return filtered
}
function MarketPreview() {
  const { state, go } = useBook(),
    prices = state.current.prices
  return (
    <section className="panel marketPreview">
      <div className="panelHead">
        <h2>行情速览</h2>
        <More onClick={() => go('markets')}>全部 15 个品种</More>
      </div>
      <div className="quickPrices">
        {['USD', 'HKD', 'SGD', 'BTC', 'ETH', 'SOL'].map((k) => {
          const q = prices[k]
          return (
            <div key={k}>
              <span>
                {k} / {['USD', 'HKD', 'SGD'].includes(k) ? 'CNY' : 'USD'}
              </span>
              <strong>{q ? fmt(q.price, +q.price < 10 ? 4 : 2) : '—'}</strong>
              <small className={q?.stale ? 'negative' : ''} title={q ? q.source + ' · ' + quoted(q) : ''}>
                {q
                  ? q.stale
                    ? '已延迟'
                    : q.kind === 'demo'
                      ? '模拟'
                      : q.kind === 'manual'
                        ? '手填'
                        : quoted(q).slice(5).replace('-', '/')
                  : state.market.busy.length
                    ? '取价中'
                    : '待更新'}
              </small>
            </div>
          )
        })}
      </div>
    </section>
  )
}
function Net() {
  const { state, go, open } = useBook(),
    v = state.current
  const [range, setRange] = useState('12')
  const points = pointsOf(state, +range, true)
  const base = state.reports.find((s) => s.current && s.scope === v.scope)
  const delta = state.delta
  return (
    <Panel
      className="netChart"
      title="净资产趋势"
      action={<Tabs value={range} onChange={setRange} items={{ '6': '半年', '12': '一年', all: '全部' }} />}
    >
      <div className="diff">
        {base && delta ? (
          <>
            <span className={tone(delta.total)}>
              {+delta.total < 0 ? <ArrowDownRight /> : +delta.total > 0 ? <ArrowUpRight /> : null}
              <Secret>{cash(delta.total, 2, true)}</Secret>
              {+base.net > 0 && <Secret>{fmt((+delta.total / +base.net) * 100, 2, true) + '%'}</Secret>}
            </span>
            <span>较 {shortDate(base.on)} 确认</span>
          </>
        ) : v.missing.length ? (
          '缺价，暂停对比'
        ) : null}
      </div>
      <div className="trendWrap">
        {points.length > 1 ? (
          <Trend points={points} onSelect={(p) => p.id && open({ type: 'snapshot', id: p.id })} />
        ) : (
          <Empty
            title={base ? '等待下次盘点' : '还没有确认记录'}
            action={
              !base && (
                <button className="link" onClick={() => go('review')}>
                  去盘点
                </button>
              )
            }
          />
        )}
      </div>
      <div className="netFoot">
        <div>
          <span className="key" />
          已确认
          <span className="key dash" />
          估算
        </div>
        <More onClick={() => go('history')}>查看历史</More>
      </div>
    </Panel>
  )
}
function groupCat(x: string) {
  if (['现金', '活期', '定存'].includes(x)) return '现金与存款'
  if (['理财', '证券基金'].includes(x)) return '证券与理财'
  return x
}
export function Allocation({ view }: { view: View }) {
  const [by, set] = useState('类别')
  const data: Record<string, number> = {}
  const total = +view.assets
  for (const p of view.lines)
    if (p.sign === 1 && p.cny && +p.cny > 0) {
      const k = by === '币种' ? p.unit : by === '地区' ? p.region : groupCat(p.category)
      data[k] = (data[k] || 0) + Number(p.cny)
    }
  const sorted = Object.entries(data)
    .sort((x, y) => y[1] - x[1])
    .map(([name, value]) => ({ name, value }))
  const rows =
    sorted.length <= 6
      ? sorted
      : [...sorted.slice(0, 5), { name: '其余', value: sorted.slice(5).reduce((n, r) => n + r.value, 0) }]
  return (
    <Panel
      title="资产结构"
      action={
        <select
          aria-label="资产结构维度"
          className="smallSelect"
          value={by}
          onChange={(e) => set(e.target.value)}
        >
          <option>类别</option>
          <option>币种</option>
          <option>地区</option>
        </select>
      }
      className="allocation"
    >
      {rows.length && total > 0 ? (
        <>
          <div className="donutWrap">
            <Donut data={rows} />
            <div className="donutCenter">
              <b>{sorted.length}</b>
              <span>{by === '类别' ? '类资产' : by}</span>
            </div>
          </div>
          <div className="legend">
            {rows.map((r, i) => (
              <div key={r.name}>
                <span>
                  <i style={{ backgroundColor: palette[i] }} />
                  {r.name}
                </span>
                <strong>{cash(r.value)}</strong>
                <span>{fmt((r.value / total) * 100, 1)}%</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <Empty title="暂无可计价资产" />
      )}
    </Panel>
  )
}
export function Arrival({ short = false }: { short?: boolean }) {
  const { state, open } = useBook()
  const [n, set] = useState('30'),
    x = state.liquidity[n === '30' ? 0 : 1]
  return (
    <Panel
      className="arrival"
      title="资金安排"
      action={<Tabs value={n} items={{ 30: '30 天', 90: '90 天' }} onChange={set} />}
    >
      {state.current.missing.length > 0 && <p className="small negative">有持仓缺价，资金安排仅供参考。</p>}
      {state.current.scope === 'edu' && <p className="small muted">教育基金全额计入专项。</p>}
      <div className="cashStrip">
        <div>
          <small>区间最低余额</small>
          <strong className={+x.low < 0 ? 'negative' : ''}>{cash(x.low)}</strong>
        </div>
        <div>
          <small>预计期末</small>
          <strong>{cash(x.end)}</strong>
        </div>
      </div>
      {x.first && (
        <Note warn>
          {x.first} 首次出现缺口，区间最大缺口 {cash(x.gap)}
        </Note>
      )}
      {x.schedule.length ? (
        <div className="entryList">
          {x.schedule.slice(0, short ? 4 : undefined).map((r, i) => (
            <div key={i}>
              <span className="cal">
                <time dateTime={r.due} title={r.due}>
                  {short ? shortDate(r.due) : r.due}
                </time>
              </span>
              <div className="grow">
                <b>{r.name}</b> {r.due < state.today && <Tag kind="warn">逾期</Tag>}
                <small>{r.unit !== 'CNY' && qty(r.value) + ' ' + r.unit}</small>
              </div>
              <strong className={tone(r.cny)}>{cash(r.cny, 2, true)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="emptySmall">期间没有已知到期款项</p>
      )}
      {!!x.unknown.length && (
        <p className="small muted">
          未计入日期或金额未定的 {x.unknown.length} 项{!short ? ' · ' + x.unknown.join('、') : ''}
        </p>
      )}
      {!short && !!x.timeline.length && (
        <details>
          <summary>按日查看余额</summary>
          {x.timeline.map((t) => (
            <div className="pair" key={t.on}>
              <span>{t.on}</span>
              <b>{cash(t.cash)}</b>
            </div>
          ))}
        </details>
      )}
      {short && (
        <div className="footLink">
          <More onClick={() => open({ type: 'plans' })}>查看安排与收支计划</More>
        </div>
      )}
    </Panel>
  )
}
function Contributions() {
  const { state, go, open } = useBook(),
    d = state.delta
  const changes = d?.accounts.filter((a) => Number(a.delta) !== 0).slice(0, 5) || []
  const mx = Math.max(1, ...changes.map((a) => Math.abs(+a.delta)))
  return (
    <Panel
      className="contributions"
      title="账户变化"
      action={<More onClick={() => go('history')}>全部分析</More>}
    >
      <div className="changeHead">
        <span>账户</span>
        <span>变动幅度</span>
        <span>较上次确认</span>
      </div>
      {changes.length ? (
        <div className="moves">
          {changes.map((r) => (
            <button
              key={r.id}
              onClick={() =>
                state.positions.some((p) => p.id === r.id)
                  ? open({ type: 'detail', id: r.id })
                  : go('accounts')
              }
            >
              <span title={r.name}>{r.name}</span>
              <span className="meter">
                <i
                  className={+r.delta < 0 ? 'down' : ''}
                  style={{ width: (Math.abs(+r.delta) * 100) / mx + '%' }}
                />
              </span>
              <strong className={tone(r.delta)}>{cash(r.delta, 2, true)}</strong>
            </button>
          ))}
        </div>
      ) : (
        <Empty title={d ? '暂无余额变化' : '暂无可比记录'} />
      )}
    </Panel>
  )
}
export function Overview() {
  const { state, go, open, scope } = useBook()
  const { checklist } = state
  const v = state.current
  const dates = v.lines
    .filter((p) => !p.transit)
    .map((p) => p.checked)
    .sort()
  return (
    <div className="stack dashboard">
      {!!v.count && <Metrics view={v} />}
      {(!!checklist.count || !state.demo) && (
        <section className="panel monthOverview">
          {!!checklist.count && (
            <div className="monthSummary">
              <div className="grow">
                <b>
                  本月已核对 {checklist.checked} / {checklist.count}
                </b>
                <small>
                  全部账本 ·{' '}
                  {checklist.count === checklist.checked
                    ? '已全部核对'
                    : '待核 ' + (checklist.count - checklist.checked) + ' 项'}
                  {!!checklist.drafts.length && ' · 暂存 ' + checklist.drafts.length + ' 份'}
                </small>
              </div>
              <div className="meter" aria-hidden="true">
                <i style={{ width: (100 * checklist.checked) / checklist.count + '%' }} />
              </div>
              <button className="link" onClick={() => go('checklist')}>
                月度核对清单
              </button>
            </div>
          )}
          {!state.demo && <BackupReminder compact />}
        </section>
      )}
      {v.scope === 'family' && v.pendingOwners.length > 0 && (
        <Note warn>
          {v.pendingOwners.length} 项教育基金归属待核，合并金额仅供试算。
          <button className="link" onClick={() => open({ type: 'detail', id: v.pendingOwners[0] })}>
            核对归属
          </button>
        </Note>
      )}
      {v.missing.length > 0 && (
        <Note warn>
          缺少 {v.missing.join('、')} 报价，已排除缺价项。
          <button className="link" onClick={() => go('markets')}>
            查看行情
          </button>
        </Note>
      )}
      {!!v.stale.length && (
        <Note warn>
          {v.stale.join('、')} 报价已延迟。{' '}
          <button className="link" onClick={() => go('markets')}>
            查看取价依据
          </button>
        </Note>
      )}
      {!v.count ? (
        <>
          <section className="panel startCard">
            <div className="startDetails">
              <div className="bigNet">
                <small>净资产 · CNY</small>
                <Secret>¥ —</Secret>
              </div>
              <h2>{scope === 'edu' ? '记录第一笔教育基金' : '添加第一笔余额'}</h2>
              <p>填写原币余额或持币数量。</p>
              <div className="row wrap">
                <button className="btn primary" onClick={() => open({ type: 'position' })}>
                  <Plus size={16} />
                  添加账户
                </button>
                <button className="btn" onClick={() => open({ type: 'import' })}>
                  <FileSpreadsheet size={16} />
                  导入表格
                </button>
              </div>
            </div>
            <div className="startArt" aria-hidden>
              <svg viewBox="0 0 342 224" fill="none">
                <g transform="translate(176 125)">
                  {[2, 1, 0].map((i) => (
                    <g key={i} transform={'translate(0 ' + (i * 26 - 42) + ')'}>
                      <path
                        d="M-122 -3 Q-131 -9 -119 -15 L-12 -70 Q0 -76 12 -70 L120 -15 Q131 -9 120 -3 L12 53 Q0 59 -12 53Z"
                        fill={['#f8fffb', '#b9dac8', '#72b19e'][i]}
                        stroke="#3d8978"
                        strokeWidth="1.5"
                      />
                    </g>
                  ))}
                  <path
                    d="M-74 -40 -42 -34 -19 -56 16 -46 52 -76M36 -74 52 -76 51 -66"
                    stroke="#187a64"
                    strokeWidth="4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <ellipse cx="-72" cy="-41" rx="9" ry="5" fill="#167862" />
                </g>
              </svg>
            </div>
          </section>
          <Arrival short />
          <MarketPreview />
          {state.reports.some((r) => r.scope === scope) && <Net />}
        </>
      ) : (
        <>
          <div className="overviewGrid">
            <Net />
            <Allocation view={v} />
          </div>
          <CashSummary />
          <div className="split dashboardLists">
            <Contributions />
            <Arrival short />
          </div>
          <MarketPreview />
          {dates.length > 0 && (
            <div className="fresh">
              <span>余额核对</span>
              <time>
                {dates[0]}
                {dates[0] !== dates.at(-1) ? ' — ' + dates.at(-1) : ''}
              </time>
            </div>
          )}
        </>
      )}
    </div>
  )
}
