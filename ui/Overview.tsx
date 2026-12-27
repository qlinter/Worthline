import { isEnglish, tx } from './i18n'
import { cash, unitPrice, sumValues, percentText } from './amounts'
import { useState } from 'react'
import { Module, PageLayout } from './PageLayout'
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
  Tabs,
  More,
  Secret,
  useBook,
  tone,
  quoted,
  Empty,
  Note,
  shortDate,
  marketSymbols,
} from './shared'
import { Trend, Donut, sliceColor } from './Charts'
import { categoryKey } from './accountFields'
import { CashSummary } from './Insights'
import type { View } from './types'
import { pointsOf, sameCoverage } from './reports'

export function Metrics({ view }: { view: View }) {
  const [all, toggle] = useState(false)
  const label = view.missing.length ? '已覆盖净资产' : '净资产'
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
            {tx(name)}
            {!!view.missing.length && kind !== 'net' && <span className="partial">{tx('· 部分')}</span>}
            {kind === 'net' && <small>CNY</small>}
            {kind === 'available' && view.cash !== view.allCash && (
              <button
                className="cashMode"
                title={
                  all ? tx('切换到自由现金，净资产不变') : tx('计入专项现金，仅切换现金口径，净资产不变')
                }
                aria-label={all ? tx('仅看自由现金') : tx('含专项现金')}
                aria-pressed={all}
                onClick={() => toggle(!all)}
              >
                <ArrowLeftRight />
                {all ? (
                  <>
                    <span className="fullLabel">{tx('仅看自由现金')}</span>
                    <span className="shortLabel">{tx('仅自由')}</span>
                  </>
                ) : (
                  tx('含专项')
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
function MarketPreview() {
  const { state, go } = useBook(),
    prices = state.current.prices
  return (
    <section className="panel">
      <div className="panelHead">
        <h2>{tx('行情速览')}</h2>
        <More onClick={() => go('markets')}>
          {tx('全部')} {marketSymbols(state).length} {tx('个品种')}
        </More>
      </div>
      <div className="quickPrices">
        {Array.from(new Set(['USD', 'HKD', 'SGD', 'BTC', 'ETH', 'SOL', ...marketSymbols(state)]))
          .filter((k) => state.currencies[k]?.enabled)
          .slice(0, 6)
          .map((k) => {
            const q = prices[k]
            return (
              <div key={k}>
                <span>
                  {k} / {state.currencies[k].kind === 'fx' ? 'CNY' : 'USD'}
                </span>
                <strong title={q?.price}>{unitPrice(q?.price)}</strong>
                <small
                  className={q?.stale ? 'negative' : ''}
                  title={q ? tx(q.source) + ' · ' + quoted(q) : ''}
                >
                  {q
                    ? q.stale
                      ? tx('已延迟')
                      : q.kind === 'demo'
                        ? tx('模拟')
                        : q.kind === 'manual'
                          ? tx('手填')
                          : isEnglish()
                            ? shortDate(q.at) +
                              (['manual', 'demo', 'reference', 'import'].includes(q.kind)
                                ? ''
                                : ' ' + q.at.slice(11, 16))
                            : quoted(q).slice(5).replace('-', '/')
                    : state.market.busy.length
                      ? tx('取价中')
                      : tx('待更新')}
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
      title={tx('净资产趋势')}
      action={<Tabs value={range} onChange={setRange} items={{ '6': '半年', '12': '一年', all: '全部' }} />}
    >
      <div className="diff">
        {base && delta && !sameCoverage(base, state.members) ? (
          tx('合并范围不同或未知')
        ) : base && delta ? (
          <>
            <span className={tone(delta.total)}>
              {+delta.total < 0 ? <ArrowDownRight /> : +delta.total > 0 ? <ArrowUpRight /> : null}
              <Secret>{cash(delta.total, true)}</Secret>
              {+base.net > 0 && <Secret>{percentText((+delta.total / +base.net) * 100, true)}</Secret>}
            </span>
            <span>{tx('较 {0} 确认', shortDate(base.on))}</span>
          </>
        ) : v.missing.length ? (
          tx('缺价，暂停对比')
        ) : null}
      </div>
      <div className="trendWrap">
        {points.length > 1 ? (
          <Trend points={points} onSelect={(p) => p.id && open({ type: 'snapshot', id: p.id })} />
        ) : (
          <Empty title={tx('暂无足够的历史数据')} />
        )}
      </div>
      <div className="netFoot">
        <div>
          <span className="key" />
          {tx('已确认')}
          <span className="key dash" />
          {tx('估算')}
        </div>
        <More onClick={() => go('history')}>{tx('查看历史')}</More>
      </div>
    </Panel>
  )
}
function Allocation({ view }: { view: View }) {
  const [by, set] = useState('类别')
  const data = new Map<string, { name: string; amounts: string[] }>()
  const total = +view.assets
  for (const p of view.lines) {
    if (p.sign !== 1 || !p.cny || +p.cny <= 0) continue
    const name = by === '币种' ? p.unit : by === '地区' ? p.region : p.categoryLabel || tx(p.category)
    const id = by === '类别' ? categoryKey(p) : name
    const group = data.get(id)
    if (group) group.amounts.push(p.cny)
    else data.set(id, { name, amounts: [p.cny] })
  }
  const rows = [...data]
    .map(([id, { name, amounts }]) => {
      const exact = sumValues(amounts)
      return { id, name, exact, value: Number(exact) }
    })
    .sort((x, y) => y.value - x.value)
  return (
    <Panel
      title={tx('资产结构')}
      action={
        <select
          aria-label={tx('资产结构维度')}
          className="smallSelect"
          value={by}
          onChange={(e) => set(e.target.value)}
        >
          <option value="类别">{tx('类别')}</option>
          <option value="币种">{tx('币种')}</option>
          <option value="地区">{tx('地区')}</option>
        </select>
      }
      className="allocation"
    >
      {rows.length && total > 0 ? (
        <>
          <div className="donutWrap">
            <Donut data={rows} dimension={tx(by)} />
            <div className="donutCenter">
              <b>{rows.length}</b>
              <span>{by === '类别' ? tx('类资产') : tx(by)}</span>
            </div>
          </div>
          <div className="legend">
            {rows.map((r, i) => (
              <div key={r.id}>
                <span>
                  <i style={{ backgroundColor: sliceColor(i) }} />
                  {r.name}
                </span>
                <strong>{cash(r.exact)}</strong>
                <span>{percentText((r.value / total) * 100)}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <Empty title={tx('暂无可计价资产')} />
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
      title={tx('账户变化')}
      action={<More onClick={() => go('history')}>{tx('全部分析')}</More>}
    >
      <div className="changeHead">
        <span>{tx('账户')}</span>
        <span>{tx('变动幅度')}</span>
        <span>{tx('较上次确认')}</span>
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
              <strong className={tone(r.delta)}>{cash(r.delta, true)}</strong>
            </button>
          ))}
        </div>
      ) : (
        <Empty title={d ? tx('暂无余额变化') : tx('暂无可比记录')} />
      )}
    </Panel>
  )
}
export function Overview() {
  const { state, go, open } = useBook()
  const v = state.current
  const dates = v.lines
    .filter((p) => !p.transit)
    .map((p) => p.checked)
    .sort()
  return (
    <div className="stack">
      {v.missing.length > 0 && (
        <Note warn>
          {tx('缺少')} {v.missing.join(tx('、'))} {tx('报价，已排除缺价项。')}
          <button className="link" onClick={() => go('markets')}>
            {tx('查看行情')}
          </button>
          <button className="link" onClick={() => go('insights', '缺价')}>
            {tx('涉及账户')}
          </button>
        </Note>
      )}
      {!!v.stale.length && (
        <Note warn>
          {v.stale.join(tx('、'))} {tx('报价已延迟。')}{' '}
          <button className="link" onClick={() => go('markets')}>
            {tx('查看取价依据')}
          </button>
          <button className="link" onClick={() => go('insights', '报价延迟')}>
            {tx('涉及账户')}
          </button>
        </Note>
      )}
      <PageLayout page="overview" className="dashboard">
        {!!v.count && (
          <Module id="metrics" label={tx('资产概览')}>
            <Metrics view={v} />
          </Module>
        )}
        {!v.count && (
          <Module id="start" label={tx('首次录入')}>
            <section className="panel startCard">
              <div>
                <div className="bigNet">
                  <small>{tx('净资产 · CNY')}</small>
                  <Secret>¥ —</Secret>
                </div>
                <h2>{tx('添加第一笔余额')}</h2>

                <div className="row wrap">
                  <button className="btn primary" onClick={() => open({ type: 'position' })}>
                    <Plus size={16} />
                    {tx('添加账户')}
                  </button>
                  <button className="btn" onClick={() => open({ type: 'import' })}>
                    <FileSpreadsheet size={16} />
                    {tx('导入表格')}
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
                          fill={['#f7faff', '#bed6ff', '#7099ee'][i]}
                          stroke="#4070c7"
                          strokeWidth="1.5"
                        />
                      </g>
                    ))}
                    <path
                      d="M-74 -40 -42 -34 -19 -56 16 -46 52 -76M36 -74 52 -76 51 -66"
                      stroke="#2459d3"
                      strokeWidth="4"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    <ellipse cx="-72" cy="-41" rx="9" ry="5" fill="#2459d3" />
                  </g>
                </svg>
              </div>
            </section>
          </Module>
        )}
        {(!!v.count || state.reports.some((r) => r.scope === v.scope)) && (
          <Module id="trend" label={tx('净资产趋势')} pair="overview">
            <Net />
          </Module>
        )}
        {!!v.count && (
          <Module id="allocation" label={tx('资产结构')} pair="overview">
            <Allocation view={v} />
          </Module>
        )}
        {!!v.count && (
          <Module id="cash" label={tx('资金可用性')}>
            <CashSummary />
          </Module>
        )}
        {!!v.count && (
          <Module id="changes" label={tx('账户变化')}>
            <Contributions />
          </Module>
        )}
        <Module id="market" label={tx('行情速览')}>
          <MarketPreview />
        </Module>
        {dates.length > 0 && (
          <Module id="fresh" label={tx('余额核对')}>
            <div className="fresh">
              <span>{tx('余额核对')}</span>
              <time>
                {dates[0]}
                {dates[0] !== dates.at(-1) ? ' — ' + dates.at(-1) : ''}
              </time>
            </div>
          </Module>
        )}
      </PageLayout>
    </div>
  )
}
