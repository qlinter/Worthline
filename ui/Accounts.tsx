import { countLabel, locale, notice, tx } from './i18n'
import { cash, qty, hasSubcent, storedPercent } from './amounts'
import { FlatAction } from './FlatAction'
import { accountSources, matchesSource } from './reportSources'
import { useState, useEffect, useMemo } from 'react'
import { Search, Edit3, ChevronRight } from 'lucide-react'
import {
  useBook,
  Loading,
  Field,
  Dialog,
  Actions,
  Tag,
  Tabs,
  Panel,
  Empty,
  Note,
  Select,
  usePagination,
  EventName,
  isCoin,
  debts,
  signedCash,
  UnitAmount,
  quoted,
  useTask,
  balance,
} from './shared'
import type { Scope, Entry, Evidence, Line, Position } from './types'
import { useResource, valuationRevision } from './useResource'
import { Metrics } from './Overview'
import { Module, PageLayout } from './PageLayout'
import { AccountTree } from './AccountTree'
import { categoryKey, linkedSpecials, optionLabels } from './accountFields'
import { AccountEvidence } from './Evidence'
import { BalanceHistory, type BalanceRecords } from './BalanceHistory'

function inScope(p: Position, scope: Scope, members: string[]) {
  return scope === 'family' ? members.includes(p.book) : p.book === scope || (scope === 'edu' && +p.share > 0)
}

export function Accounts() {
  const { state, open } = useBook(),
    v = state.current
  const [layout, mode] = useState('list')
  const [query, search] = useState(''),
    [tab, setTab] = useState('all'),
    [cat, filter] = useState(''),
    [unit, currency] = useState(''),
    [sort, order] = useState('value')
  useEffect(() => {
    if (cat && !state.categoryOptions[cat]) filter('')
  }, [cat, state.categoryOptions])
  const term = query.trim().toLowerCase()
  const flags = useMemo(() => accountSources(state), [state])
  const issue = flags.find((g) => matchesSource(g, term))
  const matches = issue && new Map(issue.rows.map((r) => [r.item.id, r.focus]))
  const list = v.lines
    .filter(
      (p) =>
        (tab === 'all' || (tab === 'asset' ? p.sign === 1 : p.sign < 0)) &&
        (!cat || !state.categoryOptions[cat] || categoryKey(p) === cat) &&
        (!unit || p.unit === unit) &&
        (!term ||
          (matches
            ? matches.has(p.id)
            : [
                p.name,
                p.institution,
                state.analysis.institutions[p.id] === '未填机构' ? '' : state.analysis.institutions[p.id],
                p.unit,
                p.region,
                p.useLabel || tx(p.use),
                p.note,
                state.bookNames[p.book],
                ...linkedSpecials(state, categoryKey(p), p).map((s) => s.name),
                p.categoryLabel || tx(p.category),
                p.area,
                p.custodyLabel || tx(p.custody || ''),
                p.wallet,
                p.network,
              ]
                .join(' ')
                .toLowerCase()
                .includes(term))),
    )
    .sort((a, b) =>
      sort === 'value'
        ? Number(b.cny) - Number(a.cny)
        : sort === 'time'
          ? a.checked.localeCompare(b.checked)
          : a.name.localeCompare(b.name, locale()),
    )
  const { items, controls, setPage } = usePagination(list)
  useEffect(() => setPage(0), [query, tab, cat, unit, sort, v.scope, setPage])
  const closed = state.positions.filter((p) => p.closed && inScope(p, v.scope, state.members))
  return (
    <PageLayout page="accounts">
      <Module id="metrics" label={tx('资产概览')}>
        <Metrics view={v} />
      </Module>
      <Module id="accounts" label={tx('账户明细')}>
        <Panel
          className="accountList"
          title={tx('账户明细 · {0}', list.length)}
          action={<Tabs items={{ list: '账户列表', tree: '树状视图' }} value={layout} onChange={mode} />}
        >
          <div className="filters">
            <Tabs items={{ all: '全部', asset: '资产', debt: '负债' }} value={tab} onChange={setTab} />
            <div className="search">
              <Search size={16} />
              <input
                aria-label={tx('查找账户')}
                value={query}
                onChange={(e) => search(e.target.value)}
                list="accountIssues"
                type="search"
                placeholder={tx('账户、机构或未填项')}
              />
              <datalist id="accountIssues">
                {flags
                  .filter((g) => g.rows.length)
                  .map((g) => (
                    <option
                      key={g.label}
                      value={tx(g.label)}
                      label={tx('{0} 项', new Set(g.rows.map((r) => r.item.id)).size)}
                    />
                  ))}
              </datalist>
            </div>
            <Select
              name={tx('分类筛选')}
              values={{
                '': tx('全部分类'),
                ...optionLabels(state.categoryOptions),
              }}
              value={cat}
              onChange={filter}
            />
            <Select
              name={tx('单位筛选')}
              values={{
                '': tx('全部单位'),
                ...Object.fromEntries(
                  Object.keys(state.currencies)
                    .filter((s) => state.units.includes(s) || v.lines.some((p) => p.unit === s))
                    .map((s) => [s, s]),
                ),
              }}
              value={unit}
              onChange={currency}
            />
            {layout === 'list' && (
              <Select
                name={tx('排序')}
                values={{ value: tx('金额从高到低'), time: tx('最久未核优先'), name: tx('按账户名称') }}
                value={sort}
                onChange={order}
              />
            )}
          </div>
          {layout === 'tree' ? (
            <AccountTree key={v.scope} list={list} matches={matches} />
          ) : list.length ? (
            <div className="tableScroll accountTable">
              <table>
                <thead>
                  <tr>
                    <th>{tx('账户 / 机构')}</th>
                    <th>{tx('分类')}</th>
                    <th className="num">{tx('原币余额 / 数量')}</th>
                    <th className="num">{tx('折合人民币')}</th>
                    <th className="date">{tx('核对日')}</th>
                    <th className="num">{tx('操作')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => (
                    <tr
                      className="click"
                      key={p.id}
                      data-same-amount={
                        (p.unit === 'CNY' && p.cny !== null && !hasSubcent(p.value)) || undefined
                      }
                      onClick={() => !p.transit && open({ type: 'detail', id: p.id })}
                    >
                      <td>
                        {p.transit ? <b>{p.name}</b> : <button className="textBtn">{p.name}</button>}
                        <small>
                          {[
                            v.scope === 'family' || p.book !== v.scope ? state.bookNames[p.book] : '',
                            p.institution,
                            p.region,
                            p.useLabel || (p.use === '自由' ? '' : tx(p.use)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </td>
                      <td>
                        {p.transit ? (
                          <Tag>{p.categoryLabel || tx(p.category)}</Tag>
                        ) : (
                          <button
                            className={'tag categoryLink' + (p.sign === -1 ? ' warn' : '')}
                            aria-label={tx('管理{0}的分类', p.name)}
                            title={tx('管理分类 · {0}', p.categoryLabel || tx(p.category))}
                            onClick={(e) => {
                              e.stopPropagation()
                              open({ type: 'categories', selected: categoryKey(p) })
                            }}
                          >
                            {p.categoryLabel || tx(p.category)}
                          </button>
                        )}
                        {+p.share > 0 && (
                          <small>
                            {state.bookNames.edu} {storedPercent(p.share)}
                          </small>
                        )}
                      </td>
                      <td className="num">
                        <UnitAmount value={p.value} unit={p.unit} />
                      </td>
                      <td className={'num ' + (p.sign === -1 ? 'negative' : '')}>
                        <b>{p.cny === null ? tx('未覆盖') : signedCash(p)}</b>
                      </td>
                      <td className="date" data-label={tx('核对日')}>
                        <time>{p.checked}</time>
                        {p.transit ? (
                          <Tag>{tx('在途')}</Tag>
                        ) : p.missing.length ? (
                          <Tag kind="warn">{tx('缺价')}</Tag>
                        ) : p.stale.length ? (
                          <Tag kind="warn">{tx('报价延迟')}</Tag>
                        ) : p.base !== p.actual ? (
                          <Tag>{tx('推算')}</Tag>
                        ) : null}
                      </td>
                      <td className="num">
                        {!p.transit && (
                          <FlatAction
                            icon={Edit3}
                            title={tx('编辑账户')}
                            label={tx('编辑 {0}', p.name)}
                            onClick={(e) => {
                              e.stopPropagation()
                              open({ type: 'position', id: p.id, focus: matches?.get(p.id) })
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={v.count ? tx('没有匹配的记录') : tx('暂无账户')} />
          )}
          {layout === 'list' && controls}
          {!!closed.length && (
            <details>
              <summary>
                {tx('已关闭的账户 ·')} {closed.length}
              </summary>
              {closed.map((p) => (
                <ClosedAccount key={p.id} account={p} />
              ))}
            </details>
          )}
        </Panel>
      </Module>
      {!!state.legacyEvents.length && (
        <Module id="events" label={tx('旧版流水')}>
          <LegacyEvents key={v.scope} />
        </Module>
      )}
    </PageLayout>
  )
}
function ClosedAccount({ account }: { account: Position }) {
  const { open, mutate, state } = useBook()
  const task = useTask()
  const [confirm, ask] = useState(false)
  const { id, name, closed } = account
  return (
    <div className="pair closedAccount">
      <button className="textBtn" onClick={() => open({ type: 'detail', id })}>
        {name}
      </button>
      <time>{closed}</time>
      <button className="link dangerText" aria-label={tx('删除账户 {0}', name)} onClick={() => ask(true)}>
        {tx('删除')}
      </button>
      {confirm && (
        <Dialog title={tx('删除已关闭的账户')} close={() => ask(false)}>
          <form
            onSubmit={task.submit(async () => {
              await mutate('remove_closed', { id, confirm: true }, tx('账户已删除'))
              ask(false)
            })}
          >
            <Note warn>
              {tx('确认删除「')}
              {state.bookNames[account.book]} · {name}
              {tx(
                '」？删除后无法撤销，历史核对、凭证和已确认报表仍会保留。凭证可在「数据管理 → 历史凭证」另存。',
              )}
            </Note>
            {task.alert}
            <Actions label={tx('确认删除')} cancel={() => ask(false)} disabled={task.pending} />
          </form>
        </Dialog>
      )}
    </div>
  )
}
export function AccountDetail({ id, holding }: { id: string; holding?: Line }) {
  const { state, open, mutate, go, setScope, scope } = useBook()
  const p = state.positions.find((r) => r.id === id)!
  const category = categoryKey(p)
  const linked = linkedSpecials(state, category, p)
  const rule = p.calcRule || state.categoryRules[p.category]
  const [confirm, ask] = useState(false)
  const task = useTask()
  const { data, error } = useResource<BalanceRecords & { evidence: Evidence[]; holding?: Line }>(
    'position/' + id + (holding ? '?full=true' : ''),
    holding ? valuationRevision(state) : state.rev,
  )
  // Cross-book special assets use the full holding, including after a correction.
  const line = p.closed
    ? undefined
    : holding
      ? (data?.holding ?? holding)
      : state.current.lines.find((l) => l.id === id)
  return (
    <Dialog title={p.name} desc={[p.institution, p.region, p.unit].filter(Boolean).join(' · ')}>
      <div className="stack compact">
        {line && (
          <>
            <div className="valueBox">
              <small>{tx('折合人民币')}</small>
              <h2>{cash(line.cny)}</h2>
              <p>
                {balance(state, line.value, p.unit)} {p.unit}
                {line.required
                  .map(
                    (s) =>
                      ' × ' + (state.current.prices[s] ? qty(state.current.prices[s].price, 2) : tx('缺价')),
                  )
                  .join('')}
              </p>
            </div>
            {line.required.map((s) => {
              const q = state.current.prices[s]
              return (
                <div className="pair" key={s}>
                  <b>
                    {s}/{isCoin(state, s) ? 'USD' : 'CNY'}
                  </b>
                  <span>{q ? tx(q.source) + ' · ' + quoted(q) : tx('暂无可信报价')}</span>
                </div>
              )
            })}
            {line.base !== line.value && (
              <Note>
                {tx('划拨份额 · 账户全额')} {balance(state, line.base, line.unit)} {line.unit}
              </Note>
            )}
          </>
        )}
        <div className="kv accountRelations">
          <span>{tx('所属账本')}</span>
          {p.closed ? (
            <b>{state.bookNames[p.book]}</b>
          ) : (
            <button
              className="link"
              onClick={() => go('accounts', p.book)}
              aria-label={tx('查看{0}的账户', state.bookNames[p.book])}
            >
              {state.bookNames[p.book]}
              <ChevronRight />
            </button>
          )}
          <span>{tx('账户分类')}</span>
          {p.closed ? (
            <b>{state.categoryOptions[category]?.name || tx(p.category)}</b>
          ) : (
            <button
              className="link"
              onClick={() => open({ type: 'categories', selected: category })}
              aria-label={tx('管理当前分类')}
            >
              {state.categoryOptions[category]?.name || tx(p.category)}
              <ChevronRight />
            </button>
          )}
          {!p.closed && !debts.includes(p.category) && (
            <>
              <span>{tx('关联专项')}</span>
              <div className="row wrap">
                {linked.map((s) => (
                  <button
                    key={s.id}
                    className="link"
                    aria-label={tx('查看专项 {0}', s.name)}
                    onClick={() => {
                      if (
                        s.kind === 'crypto' &&
                        scope !== p.book &&
                        !(scope === 'family' && state.members.includes(p.book))
                      )
                        setScope(p.book)
                      go('special', s.id)
                    }}
                  >
                    {s.name}
                    <ChevronRight />
                  </button>
                ))}
                {!linked.length &&
                  (state.specialLinks.some((s) => s.kind !== 'crypto') ? (
                    <button className="link" onClick={() => open({ type: 'categories', selected: category })}>
                      {tx('设置关联')}
                      <ChevronRight />
                    </button>
                  ) : (
                    <button className="link" onClick={() => go('special')}>
                      {tx('前往专项资产')}
                      <ChevronRight />
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>
        <div className="kv">
          <span>{tx('计算规则')}</span>
          <b>
            {state.ruleNames.category[rule]}
            {rule === '理财' &&
              (p.redeemDays || p.redeemConfirmed ? tx(' · {0} 天到账', p.redeemDays) : tx(' · 到账待确认'))}
            {rule === '定存' && p.renew && tx(' · 到期续存')}
            {rule === '应收' && (p.certain ? tx(' · 已确认') : tx(' · 待确认'))}
          </b>
          {!debts.includes(p.category) && (
            <>
              <span>{tx('资金限制')}</span>
              <b>{state.useOptions[p.useKey || p.use]?.name || tx(p.use)}</b>
            </>
          )}
          {(p.area || p.custody) && (
            <>
              <span>{tx('地区及托管')}</span>
              <b>
                {[p.region, p.area, p.custody && state.custodyOptions[p.custody]?.name]
                  .filter(Boolean)
                  .join(' · ')}
              </b>
            </>
          )}
          {p.wallet && (
            <>
              <span>{tx('crypto 账户')}</span>
              <b>{p.wallet}</b>
            </>
          )}
          {!!p.network && (
            <>
              <span>{tx('网络 / 位置')}</span>
              <b>{p.network}</b>
            </>
          )}
          {!!p.due && (
            <>
              <span>{tx('到期日')}</span>
              <b>{p.due}</b>
            </>
          )}
          {!!p.source && (
            <>
              <span>{tx('原始来源')}</span>
              <b>{notice(p.source)}</b>
            </>
          )}
          {!!p.note && (
            <>
              <span>{tx('备注')}</span>
              <b>{p.note}</b>
            </>
          )}
          {+p.share > 0 && (
            <>
              <span>
                {state.bookNames.edu}
                {tx('占用')}
              </span>
              <b>{storedPercent(p.share)}</b>
            </>
          )}
        </div>
        <AccountEvidence id={id} items={data?.evidence ?? []} />
        <h3>{tx('核对记录')}</h3>
        {error ? (
          <Note warn>{error}</Note>
        ) : !data ? (
          <Loading />
        ) : (
          <BalanceHistory key={id} account={p} records={data} />
        )}
        {task.alert}
        {confirm && <Note warn>{tx('余额归零后可关闭账户，历史记录保留。')}</Note>}
        {!p.closed && (
          <div className="actions">
            {confirm ? (
              <>
                <button className="btn" onClick={() => ask(false)}>
                  {tx('取消')}
                </button>
                <button
                  className="btn danger"
                  onClick={() =>
                    task.run(async () => {
                      await mutate('close', { id }, tx('账户已关闭'))
                      open(null)
                    })
                  }
                >
                  {tx('确认关闭')}
                </button>
              </>
            ) : (
              <>
                <button className="link dangerText" onClick={() => ask(true)}>
                  {tx('关闭账户')}
                </button>
                <span className="grow" />
                <button className="btn primary" onClick={() => open({ type: 'position', id, line })}>
                  <Edit3 size={15} />
                  {tx('编辑')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}

function LegacyEvents() {
  const { state, mutate, scope } = useBook()
  const [action, setAction] = useState<Entry | null>(null),
    [on, when] = useState(state.today),
    [included, include] = useState(false)
  const task = useTask()
  const [tab, set] = useState('all')
  const ids = new Set(state.positions.filter((p) => inScope(p, scope, state.members)).map((p) => p.id))
  const legacy = state.legacyEvents.filter((e) => ids.has(e.src) || ids.has(e.dst))
  const pending = legacy.filter((e) => e.pending && !e.void)
  const events = legacy
    .filter((e) => (tab === 'void' ? !!e.void : !e.void && (tab === 'all' || e.pending)))
    .sort((a, b) => b.on.localeCompare(a.on))
  const { items, controls, setPage } = usePagination(events)
  if (!legacy.length) return null
  return (
    <details className="panel legacy" open={pending.length > 0}>
      <summary>
        {tx('旧版入账流水 ·')} {legacy.length} {countLabel(legacy.length, '笔')}
        {pending.length > 0 && tx(' · {0} 笔在途', pending.length)}
      </summary>

      <Panel
        title={tx('历史流水')}
        action={
          <Tabs
            items={{ all: '全部', pending: '在途', void: '已作废' }}
            value={tab}
            onChange={(v) => {
              set(v)
              setPage(0)
            }}
          />
        }
      >
        {events.length ? (
          <div className="tableScroll activityTable">
            <table>
              <thead>
                <tr>
                  <th className="date">{tx('日期')}</th>
                  <th>{tx('变动')}</th>
                  <th>{tx('账户')}</th>
                  <th className="num">{tx('发生额')}</th>
                  <th>{tx('说明')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id}>
                    <td className="date">
                      <time>{e.on}</time>
                    </td>
                    <td>
                      <Tag>{e.type}</Tag>
                      {e.pending && <Tag kind="warn">{tx('在途')}</Tag>}
                    </td>
                    <td>
                      <EventName item={e} positions={state.positions} />
                      {e.arrived && (
                        <small>
                          {e.arrived} {tx('到账')}
                        </small>
                      )}
                    </td>
                    <td className="num">
                      <b>
                        <UnitAmount value={e.amount} unit={e.unit} />
                      </b>
                      {e.unit !== e.targetUnit && (
                        <small>
                          {tx('到账')} <UnitAmount value={e.received} unit={e.targetUnit} />
                        </small>
                      )}
                      {+e.fee > 0 && (
                        <small>
                          {tx('手续费')} {balance(state, e.fee, e.unit)}
                        </small>
                      )}
                    </td>
                    <td>
                      {e.note || '—'}
                      {e.included && <small>{tx('含于同日核对')}</small>}
                      {e.void && (
                        <small>
                          {tx('作废 ·')} {e.reason}
                        </small>
                      )}
                    </td>
                    <td>
                      <div className="row">
                        {e.pending && !e.void && (
                          <button
                            className="link"
                            onClick={() => {
                              include(false)
                              when(state.today)
                              setAction(e)
                            }}
                          >
                            {tx('确认到账')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={tx('暂无变动记录')} />
        )}
        {controls}
      </Panel>
      {action && (
        <Dialog title={tx('确认旧版在途到账')} close={() => setAction(null)}>
          <form
            onSubmit={task.submit(async () => {
              await mutate('legacy_arrive', { id: action.id, on, included }, tx('已确认旧版转账到账'))
              setAction(null)
              setPage(0)
            })}
          >
            <p>
              <EventName item={action} positions={state.positions} /> ·{' '}
              {balance(state, action.received, action.targetUnit)} {action.targetUnit}
            </p>
            <Note warn>
              {tx(
                '确认后将移除在途金额，并按到账日计入收款账户。若当日实数已含此款，请勾选下方选项避免重复计算。',
              )}
            </Note>
            <Field label={tx('实际到账日期')}>
              <input
                required
                type="date"
                value={on}
                max={state.today}
                min={action.on}
                onChange={(e) => when(e.target.value)}
              />
            </Field>
            <label className="check">
              <input type="checkbox" checked={included} onChange={(e) => include(e.target.checked)} />
              {tx('收款账户当日实数已含这笔到账')}
            </label>
            {task.alert}
            <Actions cancel={() => setAction(null)} label={tx('确认到账')} />
          </form>
        </Dialog>
      )}
    </details>
  )
}
