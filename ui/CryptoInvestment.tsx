import { dollars, percentText, axisAmount } from './amounts'
import { useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, FileInput, Pencil, Plus } from 'lucide-react'
import { Draw, sliceColor } from './Charts'
import { CryptoImport } from './CryptoImport'
import { Holdings, Trades, type Filter } from './CryptoTables'
import { TradeDialog, type Editing } from './CryptoTrade'
import type { Journal, Portfolio, Trade } from './crypto'
import { Loading, Note, Select, Tabs, tone, useBook, usePagination } from './shared'
import { useResource } from './useResource'
import { FlatAction } from './FlatAction'
import { SpecialHeader, SpecialExtras } from './SpecialHeader'
import { fieldMetrics, type Section, type Metrics as Columns } from './specials'

type Analysis = { view: Portfolio }

export function CryptoInvestment({
  compact,
  section,
  defaults,
}: {
  compact: boolean
  section: Section
  defaults: Record<string, string>
}) {
  const { state, scope } = useBook()
  const { data, error } = useResource<Journal>(
    'crypto?scope=' + encodeURIComponent(scope) + '&section=' + encodeURIComponent(section.id),
    [state.rev, state.market.revision, state.today].join(':'),
  )
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    )
  if (!data) return <Loading />
  return (
    <JournalPanel
      key={scope}
      journal={data}
      compact={compact}
      section={section}
      fields={fieldMetrics(section, defaults)}
    />
  )
}

function JournalPanel({
  journal,
  compact,
  section,
  fields,
}: {
  section: Section
  fields: Columns
  journal: Journal
  compact: boolean
}) {
  const { state, scope, go } = useBook()
  const [tab, show] = useState('holdings')
  const [filter, apply] = useState<Filter>({})
  const [listVersion, resetList] = useState(0)
  const [selection, edit] = useState<Editing>()
  const [upload, importing] = useState(false)
  const { rows, views, excluded } = journal
  const view = views.USD
  const ready = scope !== 'family' || !!state.members.length
  const hasTrades = rows.length > 0
  const warnings =
    rows.some((r) => r.short) ||
    !!(view.mismatches || view.missing.length || view.pending || view.stale.length)
  function details(target: string, initial: Filter = {}) {
    apply(initial)
    show(target)
    if (compact) go('special', section.id)
  }
  function done() {
    if (!selection?.row) resetList((n) => n + 1)
    importing(false)
    edit(undefined)
    details('trades')
  }
  function opening(book: string, unit: string) {
    if (compact) details('holdings')
    edit({ journal, initial: { book, unit } })
  }
  const first = view.holdings[0]
  const start = ready && !hasTrades && (
    <div className="cryptoStart">
      <span>{first ? view.holdings.length + ' 项持仓可核对' : '暂无交易'}</span>
      {first && (
        <button className="quietAction" onClick={() => opening(first.book, first.unit)}>
          补记期初
        </button>
      )}
    </div>
  )
  const actions = (
    <div className="cryptoActions">
      <FlatAction
        icon={FileInput}
        label="导入表格"
        title="导入交易表"
        disabled={!ready}
        onClick={() => {
          if (compact) details('trades')
          importing(true)
        }}
      />
      <button
        className={compact ? 'quietAction' : 'btn primary'}
        disabled={!ready}
        onClick={() => {
          if (compact) details('trades')
          edit({ journal })
        }}
      >
        <Plus size={16} />
        记一笔
      </button>
    </div>
  )
  function navigation(context: ReactNode) {
    return (
      <div className="cryptoNav">
        <Tabs value={tab} items={{ holdings: '持仓', trades: '交易' }} onChange={(key) => details(key)} />
        {context}
        {actions}
      </div>
    )
  }
  const byCoin = (unit: string) => details('trades', { unit })
  return (
    <section className="panel specialPanel cryptoJournal" aria-label={section.name}>
      <SpecialHeader
        row={section}
        compact={compact}
        onView={() => details('holdings')}
        subtitle={
          state.scopes[scope] +
          ' · ' +
          (scope === 'family' ? state.members.length + ' 个账本 · ' : '') +
          rows.length +
          ' 笔记录 · USD'
        }
      />
      {compact && <div className="cryptoHeading">{actions}</div>}
      {!hasTrades && !!section.trades && <OtherBooks section={section} />}
      {hasTrades && <Metrics compact={compact} fields={fields} view={view} />}
      {compact ? (
        <>
          {start}
          <SpecialExtras row={section} />
          {!ready ? (
            <small className="cryptoWarn">未选择合并账本</small>
          ) : (
            warnings &&
            hasTrades && (
              <button type="button" className="quietAction cryptoWarn" onClick={() => details('holdings')}>
                有待核对项 <ArrowRight size={14} />
              </button>
            )
          )}
        </>
      ) : !ready ? (
        <Note>请先到「管理账本」选择参与合并的账本。</Note>
      ) : tab === 'holdings' ? (
        <>
          {navigation(
            first && (
              <small className="cryptoCount">{new Set(view.holdings.map((h) => h.unit)).size} 个币种</small>
            ),
          )}
          {start}
          {hasTrades && warnings && (
            <ReviewLinks section={section} view={view} rows={rows} details={details} />
          )}
          {first && (
            <Holdings section={section} view={view} excluded={excluded} filter={byCoin} opening={opening} />
          )}
          {hasTrades && <Charts fields={fields} view={view} today={state.today} filter={byCoin} />}
          <SpecialExtras row={section} />
        </>
      ) : (
        <Trades
          key={listVersion}
          navigation={navigation}
          rows={rows}
          initial={filter}
          edit={(row, remove) => edit({ journal, row, remove })}
        />
      )}
      {selection && (
        <TradeDialog section={section} selection={selection} close={() => edit(undefined)} done={done} />
      )}
      {upload && <CryptoImport section={section} close={() => importing(false)} done={done} />}
    </section>
  )
}

function OtherBooks({ section }: { section: Section }) {
  const { state, setScope } = useBook()
  const others = Object.entries(section.tradeBooks || {}).filter(([id]) => state.owners[id])
  if (!others.length) return null
  return (
    <div className="cryptoBooks">
      <small>当前账本没有交易</small>
      <div className="row wrap">
        {others.map(([id, n]) => (
          <button key={id} className="link" onClick={() => setScope(id)}>
            切换到{state.bookNames[id]} · {n} 笔<ArrowRight size={14} />
          </button>
        ))}
      </div>
    </div>
  )
}

function Metrics({
  view: v,
  fields: { hidden, labels },
  compact,
}: Analysis & { fields: Columns; compact: boolean }) {
  const value = !hidden.includes('value')
  const net = !hidden.includes('net')
  const gain = !hidden.includes('gain')
  if (!value && !net && !gain) return null
  const metrics = (
    <div className="cryptoMetrics" aria-live="polite">
      {value && (
        <div>
          <small>{labels.value}</small>
          <strong>
            {v.value === null ? (v.missing.length ? '待补行情' : '待核数量') : dollars(v.value)}
          </strong>
        </div>
      )}
      {net && (
        <div>
          <small>{labels.net}</small>
          <strong>
            {v.opening === null ? '待补期初成本' : v.invested === null ? '待补折算' : dollars(v.invested)}
          </strong>
        </div>
      )}
      {gain && (
        <div>
          <small>{labels.gain}</small>
          <strong className={v.gain === null ? '' : tone(v.gain)}>
            {v.gain === null ? '待核对' : dollars(v.gain, true)}
          </strong>
        </div>
      )}
    </div>
  )
  if (compact) return metrics
  if (!net && !gain) return <div className="cryptoSummary">{metrics}</div>
  return (
    <details className="cryptoSummary">
      <summary aria-label="市值与盈亏明细">
        {metrics}
        <ChevronDown size={18} />
      </summary>
      <dl className="cryptoFacts">
        {net && (
          <>
            <div>
              <dt>期初成本</dt>
              <dd>{v.opening === null ? '待补成本' : dollars(v.opening)}</dd>
            </div>
            <div>
              <dt>累计投入</dt>
              <dd>{dollars(v.deposits)}</dd>
            </div>
            <div>
              <dt>累计回收</dt>
              <dd>{dollars(v.withdrawals)}</dd>
            </div>
          </>
        )}
        {gain && (
          <>
            <div>
              <dt>已实现盈亏</dt>
              <dd>{dollars(v.realized, true)}</dd>
            </div>
            <div>
              <dt>浮动盈亏</dt>
              <dd>{dollars(v.unrealized, true)}</dd>
            </div>
          </>
        )}
      </dl>
    </details>
  )
}

function ReviewLinks({
  view: v,
  rows,
  details,
  section,
}: Analysis & { section: Section; rows: Trade[]; details: (t: string, f?: Filter) => void }) {
  const { go, open } = useBook()
  const manual = (unit: string) => section.tokens?.some((t) => t.symbol === unit)
  const missing = v.missing.filter((s) => !manual(s))
  const custom = [...v.missing, ...v.stale].filter(manual)
  const stale = v.stale.filter((s) => !manual(s))
  const missingCosts = rows.filter((r) => r.kind === 'opening' && !r.values.USD).length
  const short = rows.filter((r) => r.short).length
  if (!short && !v.pending && !v.missing.length && !v.stale.length) return null
  return (
    <div className="cryptoIssues">
      {!!v.pending && (
        <button className="link" onClick={() => details('trades', { status: 'pending' })}>
          {v.pending} 笔
          {missingCosts === v.pending ? '待补期初成本' : missingCosts ? '待补金额' : '待补美元折算'}
        </button>
      )}
      {!!short && (
        <button className="link" onClick={() => details('trades', { status: 'short' })}>
          {short} 笔数量不足
        </button>
      )}
      {!!missing.length && (
        <button className="link" onClick={() => go('markets')}>
          缺少 {missing.join('、')} 行情 <ArrowUpRight size={14} />
        </button>
      )}
      {!!custom.length && (
        <button className="link" onClick={() => open({ type: 'special', id: section.id })}>
          更新 {custom.join('、')} 手填现价 <Pencil size={13} />
        </button>
      )}
      {!!stale.length && <span>{stale.join('、')} 报价延迟</span>}
    </div>
  )
}

function Charts({
  fields: { hidden, labels },
  view,
  today,
  filter,
}: Analysis & { fields: Columns; today: string; filter: (unit: string) => void }) {
  const [expanded, expand] = useState(false)
  const distribution = !hidden.includes('distribution')
  const history = !hidden.includes('history')
  if (!distribution && !history) return null
  const title = [distribution && labels.distribution, history && labels.history].filter(Boolean).join('与')
  return (
    <div className="cryptoCharts">
      <button className="cryptoDisclosure" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {title} <ChevronDown size={16} />
      </button>
      {expanded && (
        <div className="cryptoOverview">
          {distribution && <Distribution title={labels.distribution} view={view} filter={filter} />}
          {history && <History title={labels.history} view={view} today={today} />}
        </div>
      )}
    </div>
  )
}

function Distribution({ view, filter, title }: Analysis & { title: string; filter: (unit: string) => void }) {
  const parts = view.distribution
  return (
    <div className="cryptoDistribution">
      <h3>{title}</h3>
      {parts.length ? (
        <>
          <div className="cryptoBar" aria-hidden>
            {parts.map((p, i) => (
              <span key={p.unit} style={{ background: sliceColor(i), flexGrow: +p.percent }} />
            ))}
          </div>
          {parts.map((p, i) => (
            <button
              className="cryptoPart"
              key={p.unit}
              onClick={() => filter(p.unit)}
              aria-label={'查看 ' + p.unit + ' 交易'}
            >
              <span style={{ background: sliceColor(i) }} />
              <b>{p.unit}</b>
              <small>{percentText(p.percent)}</small>
              <strong>{dollars(p.value)}</strong>
            </button>
          ))}
        </>
      ) : (
        <p className="cryptoBlank">{view.value === null ? '核对数量与报价后可查看分布' : '当前没有持仓'}</p>
      )}
    </div>
  )
}

function History({ view, today, title }: Analysis & { today: string; title: string }) {
  const [kind, set] = useState('invested')
  const key = kind as 'invested' | 'gain' | 'value'
  const points = [...view.history, { on: today, ...view }]
  const labels = { invested: '净投入（含期初）', value: '市值', gain: '盈亏' }
  const series = points.map((p) => (p[key] === null ? null : Number(p[key])))
  const usable = series.filter((n) => n !== null).length
  const { items, controls } = usePagination(points.slice().reverse(), 6)
  return (
    <div className="cryptoHistory">
      <div className="spaced">
        <h3>{title}</h3>
        <Select name="投资趋势指标" value={kind} values={labels} onChange={set} />
      </div>
      {usable < 2 ? (
        <p className="cryptoBlank">{view.mismatches ? '请先核对持仓差额' : '至少需要两个可用时点'}</p>
      ) : (
        <div className="cryptoPlot">
          <Draw
            label={'Crypto ' + labels[key] + '趋势 · USD'}
            option={{
              animation: false,
              grid: { left: 1, right: 18, top: 12, bottom: 3, containLabel: true },
              tooltip: {
                trigger: 'axis',
                confine: true,
                renderMode: 'richText',
                formatter: (items: { dataIndex: number }[]) => {
                  const p = points[items[0]?.dataIndex]
                  return p ? p.on + '  ' + labels[key] + '\n' + dollars(p[key]) : ''
                },
              },
              xAxis: {
                type: 'category',
                data: points.map((p) => (p.on === today ? '今天' : p.on.slice(0, 7))),
                boundaryGap: false,
                axisLabel: { hideOverlap: true, color: '#798ca8' },
                axisTick: { show: false },
                axisLine: { show: false },
              },
              yAxis: {
                type: 'value',
                scale: true,
                splitNumber: 3,
                minInterval: 0.01,
                splitLine: { lineStyle: { type: 'dashed', opacity: 0.35 } },
                axisLabel: {
                  color: '#798ca8',
                  formatter: axisAmount,
                },
              },
              series: [
                {
                  type: 'line',
                  step: key === 'invested' ? 'end' : false,
                  connectNulls: false,
                  data: series,
                  symbol: 'circle',
                  symbolSize: points.length > 60 ? 4 : 7,
                  showAllSymbol: true,
                  lineStyle: { width: 2 },
                  color: '#427bec',
                  areaStyle: { opacity: 0.07 },
                },
              ],
            }}
          />
        </div>
      )}
      {view.history.length > 0 && (
        <details className="cryptoDetails">
          <summary>月末明细</summary>
          <div className="cryptoHistoryRow">
            <small>日期</small>
            <small title="含期初成本">净投入</small>
            <small>市值</small>
            <small>盈亏</small>
          </div>
          {items.map((p) => (
            <div className="cryptoHistoryRow" key={p.on}>
              <span>{p.on}</span>
              <span>{dollars(p.invested)}</span>
              <span>{dollars(p.value)}</span>
              <span>{dollars(p.gain, true)}</span>
            </div>
          ))}
          {controls}
        </details>
      )}
    </div>
  )
}
