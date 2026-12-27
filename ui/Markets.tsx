import { isEnglish, notice, tx } from './i18n'
import { qty, unitPrice } from './amounts'
import { FlatAction } from './FlatAction'
import { useState, useEffect } from 'react'
import { SourceItem } from './ReportLookup'
import { Module, PageLayout } from './PageLayout'
import { api, errorText } from './api'
import { Edit3, Radio, History } from 'lucide-react'
import {
  Panel,
  Loading,
  Field,
  Dialog,
  Actions,
  useBook,
  quoted,
  time,
  Tag,
  Note,
  Select,
  isCoin,
  marketSymbols,
  useTask,
  offset,
} from './shared'
import type { Quote } from './types'

const kinds: Record<string, string> = {
  portfolio: '专项手填',
  minute: '盘中',
  bank: '银行牌价',
  reference: '参考汇率',
  manual: '手填',
  demo: '模拟',
  import: '原表',
  crypto: '市场报价',
}
function MarketLabel({ q }: { q?: Quote }) {
  if (!q) return <Tag kind="warn">{tx('缺价')}</Tag>
  if (q.cached) return <Tag kind="warn">{tx('沿用缓存')}</Tag>
  if (q.stale) return <Tag kind="warn">{tx('已延迟')}</Tag>
  return (
    <Tag kind={['crypto', 'bank', 'minute'].includes(q.kind) ? 'ok' : ''}>
      {q.historical ? tx('回补估算') : tx(kinds[q.kind])}
    </Tag>
  )
}
function Table({ symbols, prices, on }: { symbols: string[]; prices?: Record<string, Quote>; on?: string }) {
  const { state, open } = useBook(),
    view = state.current
  const [expand, set] = useState('')
  const src = prices || view.prices
  return (
    <div className="tableScroll">
      <table className="marketTable">
        <thead>
          <tr>
            <th>{tx('品种')}</th>
            <th className="num">{tx('报价')}</th>
            <th>{tx('行情来源')}</th>
            <th className="date">{tx('报价时间')}</th>
            <th className="status">{tx('状态')}</th>
            <th className="actionCell">{tx('操作')}</th>
          </tr>
        </thead>
        {symbols.map((s) => {
          const q = src[s],
            coin = isCoin(state, s)
          return (
            <tbody key={s}>
              <tr onClick={() => set(expand === s ? '' : s)} className="click">
                <td>
                  <div className="row">
                    <span className={'symbol ' + (coin ? 'coin' : '')}>{s.slice(0, 1)}</span>
                    <div>
                      <b>{s}</b>
                      <small>{isEnglish() ? state.currencies[s]?.en : state.currencies[s]?.name}</small>
                    </div>
                  </div>
                </td>
                <td className="num">
                  <span className="amountUnit" title={q?.price}>
                    <b>{unitPrice(q?.price)}</b>
                    <span className="unitCode">{coin ? 'USD' : 'CNY'}</span>
                  </span>
                </td>
                <td>{q?.source ? tx(q.source) : tx('待获取')}</td>
                <td className="date">
                  <button
                    type="button"
                    aria-expanded={expand === s}
                    aria-label={tx('{0} 报价详情', s)}
                    className="textBtn"
                  >
                    <time>{q ? quoted(q) : '—'}</time>
                  </button>
                </td>
                <td className="status">
                  <MarketLabel q={q} />
                </td>
                <td className="actionCell">
                  <FlatAction
                    icon={Edit3}
                    label={q?.kind === 'manual' ? tx('管理') : tx('手填')}
                    title={(q?.kind === 'manual' ? tx('管理') : tx('手填')) + ' ' + s + tx(' 报价')}
                    onClick={(e) => {
                      e.stopPropagation()
                      open({ type: 'price', symbol: s, date: on, quote: q })
                    }}
                  />
                </td>
              </tr>
              {expand === s && (
                <tr>
                  <td colSpan={6}>
                    <div className="quotePath">
                      {q ? (
                        <>
                          <span>
                            {!coin && qty(q.price, 2) + ' CNY · '}
                            {q.kind === 'manual' ? q.path : notice(q.path)}
                          </span>
                          <span>
                            {tx('接收于')} {time(q.received)}
                          </span>
                          {q.until && (
                            <span>
                              {tx('有效至')} {q.until}
                            </span>
                          )}
                          {coin && (
                            <span>
                              {qty(q.price, 2)} USD × {src.USD ? qty(src.USD.price, 2) : tx('缺汇率')}{' '}
                              {src.USD ? '≈ ' + qty(+(+q.price * +src.USD.price).toFixed(8), 2) + ' CNY' : ''}
                            </span>
                          )}
                        </>
                      ) : (
                        <span>{tx('当前没有可信报价，相关持仓只显示原值。')}</span>
                      )}
                    </div>
                    {!on &&
                      view.lines
                        .filter((p) => Number(p.value) && p.required.includes(s))
                        .map((item) => (
                          <SourceItem key={item.id} row={{ item, inspect: true }} showAmount={false} />
                        ))}
                  </td>
                </tr>
              )}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}
export function Markets() {
  const { state, refresh, mutate, refreshing, open } = useBook()
  const { market: m, settings, current: v } = state
  const task = useTask()
  const [date, d] = useState(offset(state.today, -1))
  const [archive, show] = useState<{ date: string; prices: Record<string, Quote> }>(),
    [err, fail] = useState('')
  const [inspect, setInspect] = useState(false)
  useEffect(() => {
    if (!inspect || !date) return
    let current = true
    fail('')
    api<Record<string, Quote>>('prices?on=' + date)
      .then((q) => {
        if (current) show({ date, prices: q })
      })
      .catch((e) => {
        if (current) fail(errorText(e))
      })
    return () => {
      current = false
    }
  }, [inspect, date, state.rev, state.market.revision])
  const info = (group: string) => m.sources.find((s) => s.id === group)
  function status(group: string) {
    const record = info(group)
    return (
      <div className="marketMeta">
        <span>
          {m.busy.includes(group)
            ? tx('正在更新…')
            : record
              ? tx('最近请求 {0} · {1} 项', time(record.received), record.count)
              : tx('尚无联网更新记录')}
        </span>
        {!!record?.notes.length && <span className="negative">{record.notes.map(notice).join(' · ')}</span>}
      </div>
    )
  }
  return (
    <PageLayout page="markets">
      <Module id="auto" label={tx('自动更新行情')}>
        <div className="autoCard">
          <div className="row">
            <span className="metricIcon accentIcon">
              <Radio size={21} />
            </span>
            <div>
              <h3>{tx('自动更新行情')}</h3>
              <small>
                {m.offline
                  ? tx('离线模式')
                  : settings.auto
                    ? tx('活跃时每 60 秒更新外汇，每 45 秒更新 crypto')
                    : tx('已暂停，可手动刷新')}
                {state.demo && tx(' · 初始报价为模拟数据')}
              </small>
            </div>
          </div>
          <button
            className={'switch ' + (settings.auto && !m.offline ? 'on' : '')}
            disabled={task.pending || m.offline}
            role="switch"
            aria-label={tx('自动更新行情')}
            aria-checked={settings.auto && !m.offline}
            onClick={() =>
              task.run(async () => {
                await mutate(
                  'settings',
                  { auto: !settings.auto },
                  settings.auto ? tx('定时更新已关闭') : tx('定时更新已开启'),
                )
                if (!settings.auto) await refresh()
              })
            }
          >
            <i />
          </button>
        </div>
        {task.alert}
        {(!!v.missing.length || !!v.stale.length) && (
          <Note warn>
            {v.missing.length ? tx('持仓缺价 {0}。', v.missing.join(tx('、'))) : ''}
            {v.stale.length ? tx('已延迟 {0}。', v.stale.join(tx('、'))) : ''} {tx('缺价项不计入估值。')}
          </Note>
        )}
      </Module>
      <Module id="fx" label={tx('外汇')}>
        <Panel title={tx('外汇')} action={<Tag>{tx('人民币 · CNY')}</Tag>}>
          <Table symbols={marketSymbols(state, 'fx')} />
          {status('fx')}
        </Panel>
      </Module>
      <Module id="crypto" label="crypto">
        <Panel title="Crypto" action={<Tag>{tx('美元 · USD')}</Tag>}>
          <Table symbols={marketSymbols(state, 'coin')} />
          {status('coin')}
        </Panel>
      </Module>
      <Module id="history" label={tx('历史行情与补录')}>
        <details className="panel priceHistory" onToggle={(e) => setInspect(e.currentTarget.open)}>
          <summary>{tx('历史行情与补录')}</summary>
          <div className="row wrap">
            <input
              type="date"
              aria-label={tx('历史行情日期')}
              max={offset(state.today, -1)}
              value={date}
              onChange={(e) => d(e.target.value)}
            />
            <button className="btn" disabled={!date} onClick={() => open({ type: 'price', date })}>
              <Edit3 size={15} />
              {tx('按日期手填')}
            </button>
            <button className="btn" disabled={!date || m.offline || refreshing} onClick={() => refresh(date)}>
              <History size={15} />
              {tx('补取这一天')}
            </button>
            <span className="small muted">
              {m.busy.includes('history') ? tx('正在请求历史报价') : notice(m.message)}
            </span>
          </div>

          {inspect &&
            date &&
            (err ? (
              <Note warn>{err}</Note>
            ) : archive?.date !== date ? (
              <Loading />
            ) : (
              <>
                <h3 className="topSpace">
                  {date} {tx('可用行情 ·')} {Object.keys(archive.prices).length}/
                  {marketSymbols(state, undefined, true).length}
                </h3>
                <Table symbols={marketSymbols(state, undefined, true)} prices={archive.prices} on={date} />
              </>
            ))}
        </details>
      </Module>
      <Module id="sources" label={tx('行情来源与隐私')}>
        <details className="panel">
          <summary>{tx('行情来源与隐私')}</summary>
          <p>{tx('基础行情按固定清单查询。自选联网币种会发送公开代码或项目标识，账户与持仓留在本机。')}</p>
          <p>
            {m.minute && tx('优先使用已配置的 Twelve Data 分钟行情。')}
            {tx('中国银行取现汇买卖均价除以 100，备用来源为欧洲央行及 Frankfurter 的日参考价。')}
          </p>
          <p>
            {tx('crypto 按项目标识取价，稳定币按市价折算。')}
            <a href="https://www.straitsx.com/xusd" target="_blank" rel="noreferrer">
              XUSD
            </a>{' '}
            {tx('和')}{' '}
            <a href="https://www.straitsx.com/xsgd" target="_blank" rel="noreferrer">
              XSGD
            </a>{' '}
            {tx('仅指 StraitsX 发行的代币。')}
          </p>

          <p>
            {tx('外汇来源')}{' '}
            <a href="https://www.boc.cn/sourcedb/whpj/" target="_blank" rel="noreferrer">
              {tx('中国银行')}
            </a>
            、
            <a
              href="https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html"
              target="_blank"
              rel="noreferrer"
            >
              {tx('欧洲央行')}
            </a>
            、
            <a href="https://frankfurter.dev/" target="_blank" rel="noreferrer">
              Frankfurter
            </a>
            {tx('。可选配 Twelve Data。代币来源')}{' '}
            <a href="https://defillama.com/" target="_blank" rel="noreferrer">
              DefiLlama
            </a>
            、
            <a href="https://www.coinlore.com/" target="_blank" rel="noreferrer">
              CoinLore
            </a>
            、
            <a href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
              CoinGecko
            </a>
            。
          </p>
        </details>
      </Module>
    </PageLayout>
  )
}
export function Override({ symbol, date, quote }: { symbol?: string; date?: string; quote?: Quote }) {
  const { state, open, mutate } = useBook(),
    task = useTask()
  const q = quote || (symbol && (!date || date === state.today) ? state.current.prices[symbol] : undefined)
  const current = q?.kind === 'manual' ? q : undefined
  const [s, select] = useState(symbol || 'USD'),
    [price, p] = useState(current?.price || ''),
    [on, when] = useState(current?.on || date || state.today),
    [until, end] = useState(current?.until || ''),
    [reason, why] = useState(current?.path || '')
  async function save(remove = false) {
    await mutate(
      'price',
      { symbol: s, price, on, until: until || on, reason, remove },
      remove ? tx('已撤销手填报价') : tx('已保存限时手填价'),
    )
    open(null)
  }
  return (
    <Dialog title={tx('手动指定报价')} desc={tx('有效期内优先使用')}>
      <form onSubmit={task.submit(() => save())}>
        <div className="formGrid">
          <Field label={tx('品种')}>
            <Select
              values={marketSymbols(state, undefined, true)}
              value={s}
              onChange={select}
              disabled={!!current}
            />
          </Field>
          <Field label={tx('每单位折合 {0}', isCoin(state, s) ? 'USD' : 'CNY')}>
            <input required inputMode="decimal" value={price} onChange={(e) => p(e.target.value)} />
          </Field>
          <Field label={tx('起始日期')}>
            <input
              type="date"
              required
              disabled={!!current}
              value={on}
              max={state.today}
              onChange={(e) => when(e.target.value)}
            />
          </Field>
          <Field label={tx('有效至（留空仅当天）')}>
            <input
              type="date"
              value={until}
              min={on}
              max={on ? offset(on, 31) : undefined}
              onChange={(e) => end(e.target.value)}
            />
          </Field>
          <Field label={tx('依据或来源')} wide>
            <input
              required
              maxLength={200}
              value={reason}
              onChange={(e) => why(e.target.value)}
              placeholder={tx('如当日银行账单显示的结算价')}
            />
          </Field>
        </div>
        {task.alert}
        <Actions label={tx('保存报价')}>
          {current && (
            <button type="button" className="link dangerText" onClick={() => task.run(() => save(true))}>
              {tx('撤销指定')}
            </button>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}
