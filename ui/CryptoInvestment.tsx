import { qty, money, unitPrice, percentText, axisAmount } from './amounts'
import { Fragment, useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, FileInput, Pencil, Plus, Trash2 } from 'lucide-react'
import { Draw, sliceColor } from './Charts'
import { CryptoImport } from './CryptoImport'
import { TradeDialog, type Editing } from './CryptoTrade'
import {
  presetId,
  tradeKinds,
  currencies,
  tradeLabel,
  type Base,
  type Journal,
  type Portfolio,
  type Trade,
} from './crypto'
import { Loading, Note, Select, Tabs, Tag, tone, useBook, usePagination } from './shared'
import { useResource } from './useResource'

import { FlatAction } from './FlatAction'
import { SpecialHeader, SpecialExtras } from './SpecialHeader'
import { fieldMetrics, type Section, type Metrics as Columns } from './specials'

type Analysis = { base: Base; view: Portfolio }
type Filter = { unit?: string; status?: string }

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
  const preferred = section.currency || 'CNY'
  const key =
    'worthline.crypto.currency.' +
    (state.storage?.backupTag || 'demo') +
    (section.id === presetId ? '' : '.' + section.id)
  const [base, choose] = useState<Base>(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved === 'USD' && preferred === 'CNY') return 'USD'
      if (saved === preferred + ':USD') return 'USD'
      if (saved === preferred + ':CNY') return 'CNY'
    } catch {
      /* The ledger preference works without local storage. */
    }
    return preferred
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, preferred + ':' + base)
    } catch {
      /* The choice is still available for this view. */
    }
  }, [key, preferred, base])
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
      base={base}
      switchBase={(s) => choose(s as Base)}
      section={section}
      fields={fieldMetrics(section, defaults)}
    />
  )
}

function JournalPanel({
  journal,
  compact,
  base,
  switchBase,
  section,
  fields,
}: {
  section: Section
  fields: Columns
  journal: Journal
  compact: boolean
  base: Base
  switchBase: (value: string) => void
}) {
  const { state, scope, go } = useBook()
  const [tab, show] = useState('overview')
  const [filter, apply] = useState<Filter>({})
  const [listVersion, resetList] = useState(0)
  const [selection, edit] = useState<Editing>()
  const [upload, importing] = useState(false)
  const { rows, views, excluded } = journal
  const view = views[base]
  const ready = scope !== 'family' || !!state.members.length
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
  const warn = rows.some((r) => r.short) || !!(view.mismatches || view.missing.length || view.pending)
  const start = ready && !rows.length && (
    <div className="cryptoStart">
      {!!view.holdings.length && <span>{view.holdings.length} 项持仓可核对</span>}
      <button
        className="quietAction"
        onClick={() => {
          if (compact) details('overview')
          const first = view.holdings[0]
          edit({
            journal,
            initial: {
              book: first?.book || (scope === 'family' ? state.members[0] : scope),
              unit: first?.unit || 'BTC',
            },
          })
        }}
      >
        补记期初
      </button>
    </div>
  )
  return (
    <section className="panel specialPanel cryptoJournal" aria-label={section.name}>
      <SpecialHeader
        row={section}
        compact={compact}
        onView={() => details('overview')}
        subtitle={
          state.scopes[scope] +
          ' · ' +
          (scope === 'family' ? state.members.length + ' 个账本 · ' : '') +
          rows.length +
          ' 笔记录'
        }
      />
      <div className="cryptoHeading">
        <div className="cryptoActions">
          <div role="group" aria-label="投资核算口径">
            <Tabs items={currencies} value={base} onChange={switchBase} />
          </div>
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
      </div>
      {!rows.length && !!section.trades && <OtherBooks section={section} />}
      {compact ? (
        <>
          {start}
          {!!rows.length && <Metrics compact fields={fields} view={view} base={base} />}
          <SpecialExtras row={section} />
          {!ready ? (
            <small className="cryptoWarn">未选择合并账本</small>
          ) : (
            warn &&
            !!rows.length && (
              <button type="button" className="quietAction cryptoWarn" onClick={() => details('overview')}>
                有待核对项 <ArrowRight size={14} />
              </button>
            )
          )}
        </>
      ) : (
        <>
          <div className="cryptoNav">
            <Tabs
              value={tab}
              items={{ overview: '投资概览', holdings: '持仓分析', trades: '交易记录' }}
              onChange={(t) => details(t)}
            />
          </div>
          {!ready ? (
            <Note>请先到「管理账本」选择参与合并的账本。</Note>
          ) : (
            <>
              {tab === 'overview' && (
                <>
                  <SpecialExtras row={section} />
                  {rows.length ? (
                    <>
                      <Metrics fields={fields} base={base} view={view} />
                      <ReviewLinks section={section} base={base} view={view} rows={rows} details={details} />
                      <div className="cryptoOverview">
                        {!fields.hidden.includes('distribution') && (
                          <Distribution
                            title={fields.labels.distribution}
                            base={base}
                            view={view}
                            filter={(unit) => details('trades', { unit })}
                          />
                        )}
                        {!fields.hidden.includes('history') && (
                          <History
                            title={fields.labels.history}
                            base={base}
                            view={view}
                            today={state.today}
                          />
                        )}
                      </div>
                      <details className="cryptoDetails">
                        <summary>核算说明 · 移动加权平均成本</summary>
                        <p>
                          法币买入和外部转入计入投入，换回法币和外部转出计入回收。币币兑换结算卖出币种的盈亏，稳定币仍在组合内。自有钱包互转只扣手续费，奖励按零成本入账。
                        </p>
                        <p>
                          净投入 = 投入 − 回收。累计盈亏 = 当前市值 − 净投入 −
                          期初成本。先按所属账本、币种分别计算，再汇总。显示金额四舍五入到分。
                        </p>
                        <p>
                          两种口径分别使用每笔交易的成交折算额。当前市值使用行情中心的最新报价，自定义代币使用本专项手填现价。未关联账户时按记录估算，有数量差异时暂停显示组合盈亏。
                        </p>
                      </details>
                    </>
                  ) : (
                    start
                  )}
                  <Holdings
                    section={section}
                    base={base}
                    view={view}
                    excluded={excluded}
                    compact
                    filter={(unit) => details('trades', { unit })}
                    show={() => details('holdings')}
                    opening={(book, unit) => edit({ journal, initial: { book, unit } })}
                  />
                </>
              )}
              {tab === 'holdings' && (
                <>
                  {!!rows.length && (
                    <ReviewLinks section={section} base={base} view={view} rows={rows} details={details} />
                  )}
                  <Holdings
                    section={section}
                    base={base}
                    view={view}
                    excluded={excluded}
                    filter={(unit) => details('trades', { unit })}
                    opening={(book, unit) => edit({ journal, initial: { book, unit } })}
                  />
                </>
              )}
              {tab === 'trades' && (
                <Trades
                  key={listVersion}
                  rows={rows}
                  initial={filter}
                  base={base}
                  edit={(row, remove) => edit({ journal, row, remove })}
                />
              )}
            </>
          )}
        </>
      )}
      {selection && (
        <TradeDialog
          section={section}
          selection={selection}
          base={base}
          close={() => edit(undefined)}
          done={done}
        />
      )}
      {upload && <CryptoImport section={section} base={base} close={() => importing(false)} done={done} />}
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
  base,
  fields: { hidden, labels },
  compact,
}: Analysis & { fields: Columns; compact?: boolean }) {
  if (['net', 'value', 'gain'].every((key) => hidden.includes(key))) return null
  return (
    <div className="cryptoMetrics" aria-live="polite">
      {!hidden.includes('net') && (
        <div>
          <small>
            {labels.net}
            {!compact && ' · ' + base}
          </small>
          <strong>{v.net === null ? '待补折算' : money(v.net, base)}</strong>
          {!compact && (
            <small>
              投入 {money(v.deposits, base)} · 回收 {money(v.withdrawals, base)}
            </small>
          )}
        </div>
      )}
      {!hidden.includes('value') && (
        <div>
          <small>
            {labels.value}
            {!compact && ' · ' + base}
          </small>
          <strong>
            {v.value === null ? (v.missing.length ? '待补行情' : '待核数量') : money(v.value, base)}
          </strong>
        </div>
      )}
      {!hidden.includes('gain') && (
        <div>
          <small>
            {labels.gain}
            {!compact && ' · ' + base}
          </small>
          <strong className={v.gain === null ? '' : tone(v.gain)}>
            {v.gain === null ? '待核对' : money(v.gain, base, true)}
          </strong>
          {!compact && (
            <small>
              {v.gain !== null
                ? '已实现 ' + money(v.realized, base, true) + ' · 未实现 ' + money(v.unrealized, base, true)
                : v.mismatches
                  ? '交易持仓与账户实数有差异'
                  : v.pending
                    ? '尚缺成交日折算或期初成本'
                    : '待核对持仓和行情'}
            </small>
          )}
        </div>
      )}
    </div>
  )
}

function ReviewLinks({
  base,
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
  const short = rows.filter((r) => r.short).length
  const other = rows.some((r) => r.kind === 'opening')
  if (!short && !other && !v.pending && !v.mismatches && !v.missing.length && !v.stale.length) return null
  return (
    <div className="cryptoIssues">
      {other && <span>期初成本 {v.opening === null ? '待补' : money(v.opening, base)}</span>}
      {!!v.pending && (
        <button className="link" onClick={() => details('trades', { status: 'pending' })}>
          {v.pending} 笔待补{currencies[base]}折算
        </button>
      )}
      {!!short && (
        <button className="link" onClick={() => details('trades', { status: 'short' })}>
          {short} 笔数量不足 · 核对期初和顺序
        </button>
      )}
      {!!v.mismatches && (
        <button className="link" onClick={() => details('holdings')}>
          {v.mismatches} 项数量差异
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

function Distribution({
  view,
  base,
  filter,
  title,
}: Analysis & { title: string; filter: (unit: string) => void }) {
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
              <strong>{money(p.value, base)}</strong>
            </button>
          ))}
        </>
      ) : (
        <p className="cryptoBlank">{view.value === null ? '核对数量与报价后可查看分布' : '当前没有持仓'}</p>
      )}
    </div>
  )
}

function History({ view, base, today, title }: Analysis & { today: string; title: string }) {
  const [kind, set] = useState('net')
  const key = kind as 'net' | 'gain' | 'value'
  const points = [...view.history, { on: today, ...view }]
  const labels = { net: '净投入', value: '市值', gain: '盈亏' }
  const series = points.map((p) => (p[key] === null ? null : Number(p[key])))
  const usable = series.filter((n) => n !== null).length
  const { items, controls } = usePagination(points.slice().reverse(), 6)
  return (
    <div className="cryptoHistory">
      <div className="spaced">
        <h3>
          {title} · {base}
        </h3>
        <Select name="投资趋势指标" value={kind} values={labels} onChange={set} />
      </div>
      {usable < 2 ? (
        <p className="cryptoBlank">{view.mismatches ? '请先核对持仓差额' : '至少需要两个可用时点'}</p>
      ) : (
        <div className="cryptoPlot">
          <Draw
            label={'Crypto ' + labels[key] + '趋势 · ' + base}
            option={{
              animation: false,
              grid: { left: 1, right: 18, top: 12, bottom: 3, containLabel: true },
              tooltip: {
                trigger: 'axis',
                confine: true,
                renderMode: 'richText',
                formatter: (items: { dataIndex: number }[]) => {
                  const p = points[items[0]?.dataIndex]
                  return p ? p.on + '  ' + labels[key] + '\n' + money(p[key], base) : ''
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
                  step: key === 'net' ? 'end' : false,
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
          <summary>查看月末数值 · 缺失报价留空</summary>
          <div className="cryptoHistoryRow">
            <small>日期</small>
            <small>净投入</small>
            <small>市值</small>
            <small>盈亏</small>
          </div>
          {items.map((p) => (
            <div className="cryptoHistoryRow" key={p.on}>
              <span>{p.on}</span>
              <span>{money(p.net, base)}</span>
              <span>{money(p.value, base)}</span>
              <span>{money(p.gain, base, true)}</span>
            </div>
          ))}
          {controls}
        </details>
      )}
    </div>
  )
}

function Holdings({
  section,
  view,
  base,
  excluded,
  compact,
  filter,
  opening,
  show,
}: Analysis & {
  section: Section
  excluded: number
  compact?: boolean
  filter: (unit: string) => void
  opening: (book: string, unit: string) => void
  show?: () => void
}) {
  const { state, scope, open } = useBook()
  const { reconcile } = section
  const compare = reconcile !== 'none'
  const holdings = view.holdings
  const [expanded, expand] = useState('')
  if (!holdings.length && compact && !excluded) return null
  return (
    <div className="cryptoHoldings">
      <div className="spaced wrap">
        <h3>{compact ? (compare ? '持仓核对' : '交易持仓') : '持仓与成本 · ' + base}</h3>
        {compact && (
          <button className="link" onClick={show}>
            查看持仓分析 <ArrowRight size={14} />
          </button>
        )}
      </div>
      {!compact && (
        <small>
          {reconcile === 'none'
            ? '仅看交易'
            : (reconcile === 'selected' ? '指定账户' : '全部账户') + ' · 差额 = 交易推算 − 账户实数'}
        </small>
      )}
      {excluded > 0 && <small>{excluded} 个法币估值账户未参与数量核对</small>}
      {!holdings.length ? (
        <p className="cryptoBlank">暂无持仓</p>
      ) : (
        <div className="cryptoTableWrap">
          <table className="cryptoTable">
            <thead>
              <tr>
                <th>币种</th>
                <th>交易推算</th>
                {compare && (
                  <>
                    <th>账户实数</th>
                    <th>差额</th>
                  </>
                )}
                {!compact && (
                  <>
                    <th>平均成本</th>
                    <th>当前单价</th>
                    <th>已实现</th>
                    <th>未实现</th>
                  </>
                )}
                <th>当前市值</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {holdings.map((h) => {
                const key = h.book + ':' + h.unit
                const description = h.unit + ' · ' + state.bookNames[h.book]
                return (
                  <Fragment key={key}>
                    <tr className="cryptoLine">
                      <td data-label="币种">
                        <button className="link" onClick={() => filter(h.unit)}>
                          {h.unit}
                        </button>
                        {scope === 'family' && <small>{state.bookNames[h.book]}</small>}
                      </td>
                      <td data-label="交易推算">
                        {qty(h.size)}
                        {h.short && <small className="cryptoWarn">数量曾不足</small>}
                      </td>
                      {compare && (
                        <>
                          <td data-label="账户实数">{h.actual === null ? '未关联' : qty(h.actual)}</td>
                          <td
                            data-label="差额"
                            className={h.difference !== null && h.difference !== '0' ? 'cryptoWarn' : ''}
                          >
                            {h.difference === '0'
                              ? '一致'
                              : (h.difference && +h.difference > 0 ? '+' : '') + qty(h.difference)}
                          </td>
                        </>
                      )}
                      {!compact && (
                        <>
                          <td data-label="平均成本" title={qty(h.average) + ' ' + base}>
                            {unitPrice(h.average, base)}
                          </td>
                          <td data-label="当前单价" title={qty(h.price) + ' ' + base}>
                            {unitPrice(h.price, base)}
                          </td>
                          <td data-label="已实现">{money(h.realized, base, true)}</td>
                          <td data-label="未实现">{money(h.unrealized, base, true)}</td>
                        </>
                      )}
                      <td data-label="当前市值">
                        <b>{money(h.value, base)}</b>
                      </td>
                      <td className="cryptoTools">
                        <button
                          className="icon"
                          aria-expanded={expanded === key}
                          aria-label={'持仓详情 ' + description}
                          title="持仓详情"
                          onClick={() => expand(expanded === key ? '' : key)}
                        >
                          <ChevronDown size={17} />
                        </button>
                      </td>
                    </tr>
                    {expanded === key && (
                      <tr className="cryptoMore">
                        <td colSpan={(compact ? 6 : 10) - (compare ? 0 : 2)}>
                          <div className="spaced wrap">
                            <div>
                              <b>
                                {description}　剩余成本 {money(h.cost, base)}
                              </b>
                              <small>{h.source ? '行情依据　' + h.source : '暂无可用行情'}</small>
                              {h.actual === null && reconcile !== 'none' && (
                                <small>尚未关联同币种的数量账户，此项按交易记录估算。</small>
                              )}
                            </div>
                            <div className="row wrap">
                              {compare &&
                                state.positions
                                  .filter(
                                    (p) =>
                                      !p.closed &&
                                      p.unit === h.unit &&
                                      p.book === h.book &&
                                      (reconcile === 'all' || section.accounts?.includes(p.id)),
                                  )
                                  .map((p) => (
                                    <button
                                      className="link cryptoAccount"
                                      key={p.id}
                                      onClick={() => open({ type: 'detail', id: p.id })}
                                    >
                                      查看账户 · {p.name}
                                      <ArrowUpRight size={14} />
                                    </button>
                                  ))}
                              <button className="link" onClick={() => filter(h.unit)}>
                                查看交易
                              </button>
                              <button className="link" onClick={() => opening(h.book, h.unit)}>
                                补记期初
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Trades({
  rows,
  initial,
  base,
  edit,
}: {
  rows: Trade[]
  initial: Filter
  base: Base
  edit: (row: Trade, remove?: boolean) => void
}) {
  const { scope, state, go } = useBook()
  const [unit, choose] = useState(initial.unit || '')
  const [status, select] = useState(initial.status || '')
  const [sheet, pick] = useState('')
  const [query, search] = useState('')
  const [from, start] = useState('')
  const [until, end] = useState('')
  const [expanded, expand] = useState('')
  const days = new Map<string, number>()
  for (const r of rows) {
    const key = r.book + ':' + r.on
    days.set(key, (days.get(key) || 0) + 1)
  }
  const units = [...new Set(rows.flatMap((r) => [r.sell, r.buy, r.feeUnit || '']).filter(Boolean))]
  const sheets = [...new Set(rows.flatMap((r) => (r.sheet ? [r.sheet] : [])))]
  useEffect(() => {
    if (unit && !rows.some((r) => r.sell === unit || r.buy === unit || r.feeUnit === unit)) choose('')
    if (sheet && !rows.some((r) => r.sheet === sheet)) pick('')
  }, [rows, unit, sheet])
  const matches = rows.filter(
    (r) =>
      (!unit || unit === r.buy || unit === r.sell || unit === r.feeUnit) &&
      (!sheet || sheet === r.sheet) &&
      (!status ||
        (status === 'short' ? r.short : status === 'pending' ? !r.values[base] : r.kind === status)) &&
      (!from || from <= r.on) &&
      (!until || until >= r.on) &&
      [r.path, r.note, r.sell, r.buy, r.feeUnit, tradeKinds[r.kind], state.bookNames[r.book], r.sheet]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const { items, controls, setPage } = usePagination(matches, 12)
  useEffect(() => setPage(0), [unit, query, status, sheet, from, until, base, setPage])
  function reset() {
    choose('')
    select('')
    pick('')
    search('')
    start('')
    end('')
  }
  return (
    <div className="cryptoTrades">
      {status === 'pending' && (
        <Note>
          <span>
            点「待补折算」填写总额。也可到
            <button className="link" onClick={() => go('markets')}>
              行情中心
            </button>
            补取对应日期的报价。期初成本请按实际情况填写。
          </span>
        </Note>
      )}
      <div className="cryptoFilters">
        <Select
          name="交易币种"
          value={unit}
          values={{ '': '全部币种', ...Object.fromEntries(units.map((u) => [u, u])) }}
          onChange={choose}
        />
        <Select
          name="交易状态"
          value={status}
          values={{
            '': '全部记录',
            pending: '待补' + currencies[base] + '折算',
            short: '数量不足',
            ...tradeKinds,
          }}
          onChange={select}
        />
        {!!sheets.length && (
          <Select
            name="来源工作表"
            value={sheet}
            values={{ '': '全部工作表', ...Object.fromEntries(sheets.map((n) => [n, n])) }}
            onChange={pick}
          />
        )}
        <input
          type="search"
          aria-label="搜索投资记录"
          placeholder="搜索路径、备注或账本"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <details className="cryptoDates">
          <summary>{from || until ? '已选日期' : '日期范围'}</summary>
          <div className="row wrap">
            <input
              type="date"
              aria-label="交易开始日期"
              value={from}
              onChange={(e) => start(e.target.value)}
            />
            <input
              type="date"
              aria-label="交易结束日期"
              value={until}
              onChange={(e) => end(e.target.value)}
            />
          </div>
        </details>
        <button className="link" onClick={reset}>
          重置筛选
        </button>
      </div>
      <small>共 {matches.length} 笔 · 日期倒序　折算显示不含手续费的成交总额</small>
      {from && until && from > until ? (
        <Note warn>开始日期不能晚于结束日期。</Note>
      ) : !items.length ? (
        <p className="cryptoBlank">{rows.length ? '没有符合筛选条件的记录' : '暂无交易记录'}</p>
      ) : (
        <div className="cryptoTableWrap">
          <table className="cryptoTable cryptoTransactions">
            <thead>
              <tr>
                <th>日期</th>
                <th>卖出</th>
                <th>卖出数量</th>
                <th>买入</th>
                <th>买入数量</th>
                <th>路径</th>
                <th>折算 · {base}</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => {
                const label = r.on + ' ' + tradeLabel(r)
                const val = r.values[base]
                const meta = [
                  r.clock?.replace(/\.0+$/, ''),
                  scope === 'family' ? state.bookNames[r.book] : '',
                  (days.get(r.book + ':' + r.on) || 0) > 1 ? '顺序 #' + r.order : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <Fragment key={r.id}>
                    <tr className="cryptoLine">
                      <td data-label="日期">
                        {r.on}
                        {meta && <small>{meta}</small>}
                      </td>
                      <td data-label="卖出">
                        {r.kind === 'trade' || r.kind === 'withdraw' ? r.sell : tradeKinds[r.kind]}
                      </td>
                      <td data-label="卖出数量">
                        {r.kind === 'trade' || r.kind === 'withdraw' ? qty(r.sold) : '—'}
                      </td>
                      <td data-label="买入">
                        <b>{r.kind === 'withdraw' ? tradeKinds.withdraw : r.buy}</b>
                      </td>
                      <td data-label="买入数量">
                        <b>{r.kind === 'withdraw' ? '—' : qty(r.bought)}</b>
                      </td>
                      <td data-label="路径">
                        {r.path || '—'}
                        {r.sheet && (
                          <small>
                            {r.sheet} · {r.line} 行
                          </small>
                        )}
                      </td>
                      <td data-label={'折算 · ' + base}>
                        {r.kind === 'transfer' ? (
                          '—'
                        ) : val ? (
                          <span title={val.source}>{money(val.amount, base)}</span>
                        ) : (
                          <button className="link" onClick={() => edit(r)}>
                            待补折算
                          </button>
                        )}
                        {r.short && <small className="cryptoWarn">数量不足</small>}
                      </td>
                      <td className="cryptoTools">
                        <button
                          className="icon"
                          title="查看折算依据"
                          aria-expanded={expanded === r.id}
                          aria-label={'交易详情 ' + label}
                          onClick={() => expand(expanded === r.id ? '' : r.id)}
                        >
                          <ChevronDown size={16} />
                        </button>
                        <FlatAction
                          className="tradeEdit"
                          icon={Pencil}
                          title="编辑记录"
                          label={'编辑记录 ' + label}
                          onClick={() => edit(r)}
                        />
                        <button
                          className="icon dangerText"
                          title="删除记录"
                          aria-label={'删除记录 ' + label}
                          onClick={() => edit(r, true)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                    {expanded === r.id && (
                      <tr className="cryptoMore">
                        <td colSpan={8}>
                          <div className="row wrap">
                            <Tag>{state.bookNames[r.book]}</Tag>
                            {!!r.fee && r.fee !== '0' && (
                              <span>
                                手续费 {qty(r.fee)} {r.feeUnit}
                              </span>
                            )}
                            {r.note && <span>{r.note}</span>}
                          </div>
                          {r.short && (
                            <small className="cryptoWarn">
                              当时持仓数量不足，请核对同日顺序、期初持仓和手续费币种。
                            </small>
                          )}
                          {r.kind !== 'transfer' &&
                            (['CNY', 'USD'] as const).map((u) => {
                              const amount = r.values[u]
                              return (
                                <small key={u}>
                                  {currencies[u]}　
                                  {amount
                                    ? money(amount.amount, u) + ' · ' + amount.source
                                    : '待补成交日折算依据'}
                                </small>
                              )
                            })}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {controls}
    </div>
  )
}
