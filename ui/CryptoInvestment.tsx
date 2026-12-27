import { countLabel, tx } from './i18n'
import { systemLabels } from './displayLabels'
import { dollars, percentText, qty, unitPrice } from './amounts'
import { useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, FileInput, Pencil, Plus } from 'lucide-react'
import { Draw, sliceColor, trendAxes } from './Charts'
import { useDark } from './Theme'
import { CryptoImport } from './CryptoImport'
import { Holdings, Trades, type Filter } from './CryptoTables'
import { TradeDialog, type Editing } from './CryptoTrade'
import type { CryptoSummary, Journal, Portfolio, Trade } from './crypto'
import { Loading, Note, Select, Tabs, tone, useBook, usePagination } from './shared'
import { useResource, valuationRevision } from './useResource'
import { FlatAction } from './FlatAction'
import { SpecialHeader, SpecialExtras } from './SpecialHeader'
import { fieldMetrics, type Section, type Metrics as Columns } from './specials'

type Analysis = { view: Portfolio }

export function CryptoInvestment({
  compact,
  section,
  defaults,
  summary,
  rev: wallRev,
}: {
  compact: boolean
  section: Section
  defaults: Record<string, string>
  summary: CryptoSummary
  rev: number
}) {
  const { state, scope, go } = useBook()
  const fields = fieldMetrics(section, defaults)
  const { data: journal, error } = useResource<Journal>(
    compact
      ? null
      : 'crypto?scope=' + encodeURIComponent(scope) + '&section=' + encodeURIComponent(section.id),
    valuationRevision(state),
  )
  const [tab, show] = useState('holdings')
  const [filter, apply] = useState<Filter>({})
  const [listVersion, resetList] = useState(0)
  const [selection, edit] = useState<Editing>()
  const [upload, importing] = useState(false)
  if (!compact && !journal) return <Loading error={error} />
  const rev = journal?.rev ?? wallRev
  const full = journal?.views.USD
  const view = full ?? summary.view
  const ready = scope !== 'family' || !!state.members.length
  const count = journal?.rows.length ?? summary.count
  const estimated = journal?.estimated ?? summary.estimated
  const hasTrades = count > 0
  const warnings = !!(
    (journal ? journal.rows.some((r) => r.short) : summary.short) ||
    view.mismatches ||
    view.missing.length ||
    view.pending ||
    view.stale.length
  )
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
    edit({ rev, initial: { book, unit } })
  }
  const first = full ? full.holdings[0] : summary.first
  const start = ready && !hasTrades && (
    <div className="cryptoStart">
      <span>
        {first ? tx('{0} 项持仓可核对', full?.holdings.length ?? summary.holdingCount) : tx('暂无交易')}
      </span>
      {first && state.currencies[first.unit]?.enabled !== false && (
        <button className="quietAction" onClick={() => opening(first.book, first.unit)}>
          {tx('补记期初')}
        </button>
      )}
    </div>
  )
  const actions = (
    <div className="cryptoActions">
      <FlatAction
        icon={FileInput}
        label={tx('导入表格')}
        title={tx('导入交易表')}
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
          edit({ rev })
        }}
      >
        <Plus size={16} />
        {tx('记一笔')}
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
  const subtitle =
    state.scopes[scope] +
    ' · ' +
    (scope === 'family' ? tx('{0} 个账本 · ', state.members.length) : '') +
    count +
    tx(' 笔记录 · USD')
  return (
    <section className="panel specialPanel cryptoJournal" aria-label={section.name}>
      <SpecialHeader
        row={section}
        compact={compact}
        onView={() => details('holdings')}
        subtitle={compact ? undefined : subtitle}
      />
      {compact && (
        <div className="cryptoHeading">
          <small>{subtitle}</small>
          {actions}
        </div>
      )}
      {!hasTrades && !!section.trades && <OtherBooks section={section} />}
      {hasTrades && <Metrics fields={fields} view={view} full={full} />}
      {estimated > 0 && (compact || tab === 'holdings') && (
        <button
          type="button"
          className="quietAction cryptoEstimates"
          onClick={() => details('trades', { status: 'estimated' })}
        >
          {tx('≈ 含')} {estimated} {tx('笔估算')} <ArrowRight size={14} />
        </button>
      )}
      {!journal || !full ? (
        <>
          {start}
          <SpecialExtras row={section} />
          {!ready ? (
            <small className="cryptoWarn">{tx('未选择合并账本')}</small>
          ) : (
            warnings &&
            hasTrades && (
              <button type="button" className="quietAction cryptoWarn" onClick={() => details('holdings')}>
                {tx('有待核对项')} <ArrowRight size={14} />
              </button>
            )
          )}
        </>
      ) : !ready ? (
        <Note>{tx('请先到「管理账本」选择参与合并的账本。')}</Note>
      ) : tab === 'holdings' ? (
        <>
          {navigation(
            first && (
              <small className="cryptoCount">
                {new Set(full.holdings.map((h) => h.unit)).size}{' '}
                {countLabel(new Set(full.holdings.map((h) => h.unit)).size, '个币种')}
              </small>
            ),
          )}
          {start}
          {hasTrades && warnings && (
            <ReviewLinks section={section} view={full} rows={journal.rows} details={details} />
          )}
          {first && (
            <Holdings
              section={section}
              view={full}
              excluded={journal.excluded}
              filter={byCoin}
              opening={opening}
            />
          )}
          {hasTrades && <Charts fields={fields} view={full} today={state.today} filter={byCoin} />}
          <SpecialExtras row={section} />
        </>
      ) : (
        <Trades
          key={listVersion}
          navigation={navigation}
          rows={journal.rows}
          initial={filter}
          edit={(row, remove) => edit({ rev, row, remove })}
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
      <small>{tx('当前账本没有交易')}</small>
      <div className="row wrap">
        {others.map(([id, n]) => (
          <button key={id} className="link" onClick={() => setScope(id)}>
            {tx('切换到')}
            {state.bookNames[id]} · {n} {countLabel(n, '笔')}
            <ArrowRight size={14} />
          </button>
        ))}
      </div>
    </div>
  )
}

function Metrics({
  view: v,
  fields: { hidden, labels },
  full,
}: {
  fields: Columns
  view: CryptoSummary['view']
  full?: Portfolio
}) {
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
            {v.value === null ? (v.missing.length ? tx('待补行情') : tx('待核数量')) : dollars(v.value)}
          </strong>
        </div>
      )}
      {net && (
        <div>
          <small>{labels.net}</small>
          <strong>
            {v.opening === null
              ? tx('待补期初成本')
              : v.invested === null
                ? tx('待补折算')
                : dollars(v.invested)}
          </strong>
        </div>
      )}
      {gain && (
        <div>
          <small>{labels.gain}</small>
          <strong className={v.gain === null ? '' : tone(v.gain)}>
            {v.gain === null ? tx('待核对') : dollars(v.gain, true)}
          </strong>
        </div>
      )}
    </div>
  )
  if (!full) return metrics
  if (!net && !gain) return <div className="cryptoSummary">{metrics}</div>
  return (
    <details className="cryptoSummary">
      <summary aria-label={tx('市值与盈亏明细')}>
        {metrics}
        <ChevronDown size={18} />
      </summary>
      <dl className="cryptoFacts">
        {net && (
          <>
            <div>
              <dt>{tx('期初成本')}</dt>
              <dd>{v.opening === null ? tx('待补成本') : dollars(v.opening)}</dd>
            </div>
            <div>
              <dt>{tx('累计投入')}</dt>
              <dd>{dollars(full.deposits)}</dd>
            </div>
            <div>
              <dt>{tx('累计回收')}</dt>
              <dd>{dollars(full.withdrawals)}</dd>
            </div>
          </>
        )}
        {gain && (
          <>
            <div>
              <dt>{tx('已实现盈亏')}</dt>
              <dd>{dollars(full.realized, true)}</dd>
            </div>
            <div>
              <dt>{tx('浮动盈亏')}</dt>
              <dd>{dollars(full.unrealized, true)}</dd>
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
          {v.pending} {countLabel(v.pending, '笔')}
          {missingCosts === v.pending
            ? tx('待补期初成本')
            : missingCosts
              ? tx('待补金额')
              : tx('待补美元折算')}
        </button>
      )}
      {!!short && (
        <button className="link" onClick={() => details('trades', { status: 'short' })}>
          {short} {tx('笔数量不足')}
        </button>
      )}
      {!!missing.length && (
        <button className="link" onClick={() => go('markets')}>
          {tx('缺少')} {missing.join(tx('、'))} {tx('行情')} <ArrowUpRight size={14} />
        </button>
      )}
      {!!custom.length && (
        <button className="link" onClick={() => open({ type: 'special', id: section.id })}>
          {tx('更新')} {custom.join(tx('、'))} {tx('手填现价')} <Pencil size={13} />
        </button>
      )}
      {!!stale.length && (
        <span>
          {stale.join(tx('、'))} {tx('报价延迟')}
        </span>
      )}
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
  const title = [distribution && labels.distribution, history && labels.history]
    .filter(Boolean)
    .join(tx('与'))
  return (
    <div className="cryptoCharts">
      <button className="cryptoDisclosure" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {title} <ChevronDown size={16} />
      </button>
      {expanded && (
        <div className="cryptoOverview">
          {distribution && <Distribution title={labels.distribution} view={view} filter={filter} />}
          {history && <History title={labels.history} view={view} today={today} />}
          <Performance view={view} filter={filter} history={history} distribution={distribution} />
        </div>
      )}
    </div>
  )
}

function Performance({
  view,
  filter,
  history,
  distribution,
}: Analysis & { filter: (unit: string) => void; history: boolean; distribution: boolean }) {
  const { xirr, issue, stable, fees, contributions } = view.performance
  const problems = {
    balance: '请先核对持仓数量和期初记录',
    quotes: '请先补齐或更新持仓报价',
    basis: '缺少成本或成交日金额',
    estimated: '含稳定币估算，请核实成交金额',
    dates: '需要不同日期的投入和回收或持仓市值',
    root: '资金流未能确定唯一可靠的年化收益率',
  }
  const [show, choose] = useState('gain')
  return (
    <div className="cryptoPerformance stack compact">
      <div className="analysisStats">
        {history && (
          <div>
            <small>{tx('资金加权年化 · XIRR')}</small>
            <strong className={tone(xirr ?? 0)}>{percentText(xirr, true)}</strong>
            <small>{issue ? tx(problems[issue]) : tx('按实际日期，含期末持仓市值')}</small>
          </div>
        )}
        {distribution && (
          <>
            <div>
              <small>{tx('稳定币占比')}</small>
              <strong>{percentText(stable)}</strong>
            </div>
            <div>
              <small>{tx('其他代币占比')}</small>
              <strong>{percentText(stable === null ? null : 100 - Number(stable))}</strong>
            </div>
          </>
        )}
      </div>
      {history && (
        <div className="row wrap spaced">
          <h3>{tx('币种表现 · USD')}</h3>
          <Tabs
            items={{ gain: '盈亏贡献', prices: '成本与现价', fees: '手续费' }}
            value={show}
            onChange={choose}
          />
        </div>
      )}
      {history &&
        (show === 'fees' ? (
          <div className="feeBreakdown">
            {!Object.keys(fees).length ? (
              <small>{tx('没有手续费记录')}</small>
            ) : (
              Object.entries(fees).map(([unit, n]) => (
                <div key={unit} className="pair">
                  <span>{unit}</span>
                  <b>{qty(n)}</b>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="analysisTable">
            <table>
              <thead>
                <tr>
                  <th>{tx('币种')}</th>
                  {(show === 'gain'
                    ? ['已实现', '未实现', '盈亏合计']
                    : ['持仓均价', '当前价格', '相对成本']
                  ).map((name) => (
                    <th key={name} className="num">
                      {tx(name)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {contributions.map((p) => (
                  <tr key={p.unit}>
                    <td>
                      <button className="link" onClick={() => filter(p.unit)}>
                        {p.unit}
                      </button>
                    </td>
                    {show === 'gain' ? (
                      <>
                        {[p.realized, p.unrealized, p.contribution].map((v, i) => (
                          <td className={'num ' + tone(v ?? 0)} key={i}>
                            {dollars(v, true)}
                          </td>
                        ))}
                      </>
                    ) : (
                      <>
                        <td className="num">{unitPrice(p.average, 'USD')}</td>
                        <td className="num">{unitPrice(p.price, 'USD')}</td>
                        <td className={'num ' + tone(p.spread ?? 0)}>{percentText(p.spread, true)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {history && <small>{tx('期初成本按记录日计入，内部换币和钱包互转不计入外部现金流。')}</small>}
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
              aria-label={tx('查看 {0} 交易', p.unit)}
            >
              <span style={{ background: sliceColor(i) }} />
              <b>{p.unit}</b>
              <small>{percentText(p.percent)}</small>
              <strong>{dollars(p.value)}</strong>
            </button>
          ))}
        </>
      ) : (
        <p className="cryptoBlank">
          {view.value === null ? tx('核对数量与报价后可查看分布') : tx('当前没有持仓')}
        </p>
      )}
    </div>
  )
}

function History({ view, today, title }: Analysis & { today: string; title: string }) {
  const dark = useDark()
  const [kind, set] = useState('invested')
  const points = [...view.history, { on: today, ...view }].map((p, i) => ({
    ...p,
    ...view.performance.progress[i],
  }))
  const labels = {
    invested: '净投入（含期初）',
    value: '市值',
    gain: '盈亏',
    deposits: '累计投入（含期初）',
    withdrawals: '累计回收',
    realized: '已实现盈亏',
    unrealized: '未实现盈亏',
  }
  const key = kind as keyof typeof labels
  const series = points.map((p) => (p[key] === null ? null : Number(p[key])))
  const usable = series.filter((n) => n !== null).length
  const { items, controls } = usePagination(points.slice().reverse(), 6)
  return (
    <div className="cryptoHistory">
      <div className="spaced">
        <h3>{title}</h3>
        <Select name={tx('投资趋势指标')} value={kind} values={systemLabels(labels)} onChange={set} />
      </div>
      {usable < 2 ? (
        <p className="cryptoBlank">{view.mismatches ? tx('请先核对持仓差额') : tx('至少需要两个可用时点')}</p>
      ) : (
        <div className="cryptoPlot">
          <Draw
            label={tx('Crypto {0}趋势 · USD', tx(labels[key]))}
            option={{
              grid: { left: 1, right: 18, top: 12, bottom: 3, containLabel: true },
              tooltip: {
                trigger: 'axis',
                formatter: (items: { dataIndex: number }[]) => {
                  const p = points[items[0]?.dataIndex]
                  return p ? p.on + '  ' + tx(labels[key]) + '\n' + dollars(p[key]) : ''
                },
              },
              ...trendAxes(
                points.map((p) => (p.on === today ? tx('今天') : p.on.slice(0, 7))),
                dark,
              ),
              series: [
                {
                  type: 'line',
                  step: ['invested', 'deposits', 'withdrawals', 'realized'].includes(key) ? 'end' : false,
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
          <summary>{tx('月末明细')}</summary>
          <div className="cryptoHistoryRow">
            <small>{tx('日期')}</small>
            <small title={tx('含期初成本')}>{tx('净投入')}</small>
            <small>{tx('市值')}</small>
            <small>{tx('盈亏')}</small>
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
