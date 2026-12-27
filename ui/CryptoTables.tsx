import { countLabel, notice, tx } from './i18n'
import { systemLabels } from './displayLabels'
import { type ReactNode, useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react'
import { dollars, percentText, qty, unitPrice } from './amounts'
import { sliceColor } from './Charts'
import { tradeDollars, tradeKinds, tradeLabel, type Holding, type Portfolio, type Trade } from './crypto'
import { FlatAction } from './FlatAction'
import { Note, Select, tone, useBook, usePagination } from './shared'
import type { Section } from './specials'

export type Filter = { unit?: string; status?: string }

function ExpandableRow({
  label,
  cells,
  columns,
  children,
}: {
  label: string
  cells: ReactNode
  columns: number
  children: ReactNode
}) {
  const [expanded, expand] = useState(false)
  const toggle = () => expand(!expanded)
  return (
    <>
      <tr
        className="cryptoLine click"
        data-open={expanded}
        onClick={(event) => {
          if (!(event.target as Element).closest('button') && !window.getSelection()?.toString()) toggle()
        }}
      >
        {cells}
        <td className="cryptoTools">
          <button type="button" className="icon" aria-label={label} aria-expanded={expanded} onClick={toggle}>
            <ChevronDown size={16} />
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="cryptoMore">
          <td colSpan={columns}>{children}</td>
        </tr>
      )}
    </>
  )
}

function hasDifference(h: Holding) {
  return h.difference !== null && h.difference !== '0'
}

type HoldingActions = {
  section: Section
  filter: (unit: string) => void
  opening: (book: string, unit: string) => void
}

function HoldingInfo({ h, section, filter, opening }: HoldingActions & { h: Holding }) {
  const { open, state } = useBook()
  const accounts =
    section.reconcile === 'none'
      ? []
      : state.positions.filter(
          (p) =>
            !p.closed &&
            p.unit === h.unit &&
            p.book === h.book &&
            (section.reconcile === 'all' || section.accounts?.includes(p.id)),
        )
  return (
    <>
      <dl className="cryptoFacts">
        <div>
          <dt>{tx('平均成本')}</dt>
          <dd title={h.average ? qty(h.average) + ' USD' : undefined}>{unitPrice(h.average, 'USD')}</dd>
        </div>
        <div>
          <dt>{tx('当前单价')}</dt>
          <dd title={h.price ? qty(h.price) + ' USD' : undefined}>{unitPrice(h.price, 'USD')}</dd>
        </div>
        <div>
          <dt>{tx('已实现盈亏')}</dt>
          <dd>{dollars(h.realized, true)}</dd>
        </div>
        <div>
          <dt>{tx('持仓占比')}</dt>
          <dd>{percentText(h.percent)}</dd>
        </div>
        <div>
          <dt>{tx('剩余成本')}</dt>
          <dd>{dollars(h.cost)}</dd>
        </div>
      </dl>
      {h.source && (
        <small>
          {tx('行情依据')}　{notice(h.source)}
        </small>
      )}
      {hasDifference(h) && (
        <small className="cryptoWarn">
          {tx('账户实数')} {qty(h.actual)} {tx('· 持有数量 − 账户实数 =')} {qty(h.difference)} {h.unit}
        </small>
      )}
      <div className="cryptoRowActions">
        <button className="link" onClick={() => filter(h.unit)}>
          {tx('查看')} {h.unit} {tx('交易')} <ArrowRight size={14} />
        </button>
        {accounts.map((p) => (
          <button
            className="link cryptoAccount"
            key={p.id}
            onClick={() => open({ type: 'detail', id: p.id })}
          >
            {tx('查看账户 ·')} {p.name} <ArrowUpRight size={14} />
          </button>
        ))}
        {state.currencies[h.unit]?.enabled !== false && (
          <button className="link" onClick={() => opening(h.book, h.unit)}>
            {tx('补记期初')}
          </button>
        )}
      </div>
    </>
  )
}

export function Holdings({
  view,
  excluded,
  ...actions
}: HoldingActions & { view: Portfolio; excluded: number }) {
  const { state, scope } = useBook()
  const [differences, onlyDifferences] = useState(false)
  const { holdings, mismatches, distribution } = view
  const filtered = differences && mismatches > 0
  const items = filtered ? holdings.filter(hasDifference) : holdings
  const colors = new Map(distribution.map((p, i) => [p.unit, sliceColor(i)]))
  return (
    <div className="cryptoHoldings">
      {mismatches > 0 && (
        <button
          className="link cryptoWarn cryptoDiscrepancies"
          aria-pressed={filtered}
          onClick={() => onlyDifferences(!filtered)}
        >
          {mismatches} {tx('项数量差异 ·')} {filtered ? tx('显示全部') : tx('只看差异')}
        </button>
      )}
      <div className="cryptoTableWrap">
        <table className="cryptoTable cryptoPositions" aria-label={tx('持仓')}>
          <thead>
            <tr>
              <th>{tx('币种')}</th>
              <th>{tx('持有数量')}</th>
              <th>{tx('市值')}</th>
              <th>{tx('浮动盈亏')}</th>
              <th aria-label={tx('明细')} />
            </tr>
          </thead>
          <tbody>
            {items.map((h) => {
              const description = h.unit + ' · ' + state.bookNames[h.book]
              return (
                <ExpandableRow
                  key={h.book + ':' + h.unit}
                  label={tx('持仓详情 {0}', description)}
                  columns={5}
                  cells={
                    <>
                      <td data-label={tx('币种')}>
                        <b className="cryptoCoin">
                          <i style={{ background: colors.get(h.unit) }} />
                          {h.unit}
                        </b>
                        {scope === 'family' && <small>{state.bookNames[h.book]}</small>}
                      </td>
                      <td data-label={tx('持有数量')}>
                        {qty(h.size)}
                        {hasDifference(h) && (
                          <small className="cryptoWarn">
                            {tx('差额')} {h.difference && +h.difference > 0 ? '+' : ''}
                            {qty(h.difference)}
                          </small>
                        )}
                        {h.short && <small className="cryptoWarn">{tx('数量曾不足')}</small>}
                      </td>
                      <td data-label={tx('市值')}>
                        <b>{dollars(h.value)}</b>
                      </td>
                      <td data-label={tx('浮动盈亏')}>
                        <b className={h.unrealized === null ? '' : tone(h.unrealized)}>
                          {dollars(h.unrealized, true)}
                        </b>
                      </td>
                    </>
                  }
                >
                  <HoldingInfo h={h} {...actions} />
                </ExpandableRow>
              )
            })}
          </tbody>
        </table>
      </div>
      {excluded > 0 && (
        <small className="cryptoExcluded">
          {excluded} {tx('个法币估值账户未参与数量核对')}
        </small>
      )}
    </div>
  )
}

function Exchange({ row }: { row: Trade }) {
  return (
    <div className="cryptoExchange">
      {row.kind === 'trade' ? (
        <>
          <b>
            {qty(row.sold)} {row.sell}
          </b>
          <span>→</span>
          <b>
            {qty(row.bought)} {row.buy}
          </b>
        </>
      ) : (
        <>
          <span>{tx(tradeKinds[row.kind])}</span>
          <b>
            {qty(row.bought)} {row.buy}
          </b>
        </>
      )}
    </div>
  )
}

function matchesStatus(row: Trade, status: string) {
  if (status === 'short') return row.short
  if (status === 'pending') return !row.values.USD
  if (status === 'estimated') return row.values.USD?.estimated
  return !status || row.kind === status
}

export function Trades({
  navigation,
  rows,
  initial,
  edit,
}: {
  navigation: (context: ReactNode) => ReactNode
  rows: Trade[]
  initial: Filter
  edit: (row: Trade, remove?: boolean) => void
}) {
  const { scope, state, go } = useBook()
  const [unit, choose] = useState(initial.unit || '')
  const [status, select] = useState(initial.status || '')
  const [query, search] = useState('')
  const [from, start] = useState('')
  const [until, end] = useState('')
  const units = [...new Set(rows.flatMap((r) => [r.sell, r.buy, r.feeUnit || '']).filter(Boolean))]
  useEffect(() => {
    if (unit && !rows.some((r) => r.sell === unit || r.buy === unit || r.feeUnit === unit)) choose('')
  }, [rows, unit])
  const matches = rows.filter(
    (r) =>
      (!unit || unit === r.buy || unit === r.sell || unit === r.feeUnit) &&
      matchesStatus(r, status) &&
      (!from || from <= r.on) &&
      (!until || until >= r.on) &&
      [
        r.path,
        r.note,
        r.sell,
        r.buy,
        r.feeUnit,
        tradeKinds[r.kind],
        tx(tradeKinds[r.kind]),
        state.bookNames[r.book],
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const { items, controls, setPage } = usePagination(matches, 12)
  useEffect(() => setPage(0), [unit, query, status, from, until, setPage])
  function reset() {
    choose('')
    select('')
    search('')
    start('')
    end('')
  }
  const [advanced, showAdvanced] = useState(!!initial.status)
  const extra = !!(query || status || from || until)
  const active = !!unit || extra
  return (
    <>
      {navigation(
        <div className="cryptoQuickFilters">
          <Select
            name={tx('交易币种')}
            value={unit}
            values={{ '': tx('全部币种'), ...Object.fromEntries(units.map((u) => [u, u])) }}
            onChange={choose}
          />
          <button
            className="quietAction"
            aria-label={tx('筛选交易')}
            aria-expanded={advanced}
            data-active={extra}
            onClick={() => showAdvanced(!advanced)}
          >
            <SlidersHorizontal size={15} />
            {tx('筛选')}
          </button>
          {active && (
            <button className="link" onClick={reset}>
              {tx('重置筛选')}
            </button>
          )}
        </div>,
      )}
      <div className="cryptoTrades">
        {advanced && (
          <div className="cryptoFilters">
            <Select
              name={tx('交易状态')}
              value={status}
              values={{
                '': tx('全部记录'),
                pending: tx('待补金额'),
                estimated: tx('稳定币估算'),
                short: tx('数量不足'),
                ...systemLabels(tradeKinds),
              }}
              onChange={select}
            />
            <input
              type="search"
              aria-label={tx('搜索投资记录')}
              placeholder={tx('搜索路径、备注或账本')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <div className="cryptoDates">
              <input
                type="date"
                aria-label={tx('交易开始日期')}
                value={from}
                onChange={(e) => start(e.target.value)}
              />
              <span>{tx('至')}</span>
              <input
                type="date"
                aria-label={tx('交易结束日期')}
                value={until}
                onChange={(e) => end(e.target.value)}
              />
            </div>
          </div>
        )}
        {status === 'pending' && matches.some((r) => r.kind !== 'opening') && (
          <Note>
            <span>
              {tx('点「待补折算」填写美元总额，或到')}
              <button className="link" onClick={() => go('markets')}>
                {tx('行情中心')}
              </button>
              {tx('补取成交日行情。')}
            </span>
          </Note>
        )}
        {active && (
          <small className="cryptoMatches">
            {tx('符合条件')} {matches.length} {countLabel(matches.length, '笔')}
          </small>
        )}
        {from && until && from > until ? (
          <Note warn>{tx('开始日期不能晚于结束日期。')}</Note>
        ) : !items.length ? (
          <p className="cryptoBlank">{rows.length ? tx('没有符合筛选条件的记录') : tx('暂无交易记录')}</p>
        ) : (
          <div className="cryptoTableWrap">
            <table className="cryptoTable cryptoTransactions" aria-label={tx('交易')}>
              <thead>
                <tr>
                  <th>{tx('日期')}</th>
                  <th>{tx('卖出 → 买入')}</th>
                  <th>{tx('折合美元')}</th>
                  <th aria-label={tx('明细')} />
                </tr>
              </thead>
              <tbody>
                {items.map((r) => {
                  const label = r.on + ' ' + tradeLabel(r)
                  const val = r.values.USD
                  const book = state.bookNames[r.book]
                  return (
                    <ExpandableRow
                      key={r.id}
                      label={tx('交易详情 {0}', label)}
                      columns={4}
                      cells={
                        <>
                          <td data-label={tx('日期')}>
                            {r.on}
                            {scope === 'family' && <small>{book}</small>}
                          </td>
                          <td data-label={tx('卖出 → 买入')}>
                            <Exchange row={r} />
                          </td>
                          <td data-label={tx('折合美元')}>
                            {r.kind === 'transfer' ? (
                              '—'
                            ) : val ? (
                              <b title={notice(val.source)}>{tradeDollars(val)}</b>
                            ) : (
                              <button className="link" onClick={() => edit(r)}>
                                {r.kind === 'opening' ? tx('待补期初成本') : tx('待补折算')}
                              </button>
                            )}
                            {r.short && <small className="cryptoWarn">{tx('数量不足')}</small>}
                          </td>
                        </>
                      }
                    >
                      <dl className="cryptoFacts">
                        <div>
                          <dt>{tx('路径')}</dt>
                          <dd>{r.path || '—'}</dd>
                        </div>
                        <div>
                          <dt>{tx('手续费')}</dt>
                          <dd>{r.fee && r.fee !== '0' ? qty(r.fee) + ' ' + r.feeUnit : tx('无')}</dd>
                        </div>
                        <div>
                          <dt>{tx('备注')}</dt>
                          <dd>{r.note || '—'}</dd>
                        </div>
                      </dl>
                      {r.short && (
                        <small className="cryptoWarn">{tx('当时持仓不足，请核对期初、交易和手续费。')}</small>
                      )}
                      <div className="cryptoRowActions">
                        <small>
                          {[
                            book,
                            r.clock?.replace(/\.0+$/, ''),
                            r.kind !== 'transfer' &&
                              (notice(val?.source) ||
                                (r.kind === 'opening' ? tx('待补期初成本') : tx('待补成交日折算依据'))),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                        <div className="row">
                          <FlatAction
                            className="tradeEdit"
                            icon={Pencil}
                            title={tx('编辑记录')}
                            label={tx('编辑记录 {0}', label)}
                            onClick={() => edit(r)}
                          />
                          <FlatAction
                            className="dangerText"
                            icon={Trash2}
                            title={tx('删除记录')}
                            label={tx('删除记录 {0}', label)}
                            onClick={() => edit(r, true)}
                          />
                        </div>
                      </div>
                    </ExpandableRow>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {controls}
      </div>
    </>
  )
}
