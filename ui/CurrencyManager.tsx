import { PageLayout, Module } from './PageLayout'
import { isEnglish, tx } from './i18n'
import { useState } from 'react'
import { Pencil, Plus, Search, Globe2, ArrowUpRight, LockKeyhole } from 'lucide-react'
import { FlatAction } from './FlatAction'
import { api } from './api'
import { useResource } from './useResource'
import {
  Actions,
  Dialog,
  Empty,
  Field,
  Loading,
  Note,
  Panel,
  Select,
  Tabs,
  Tag,
  useBook,
  usePagination,
  useTask,
  useWindowGuard,
} from './shared'
import type { Currency } from './types'

type Candidate = Pick<Currency, 'ref' | 'ticker' | 'name'>
type Local = { section: string; name: string; symbol: string; price: string; on: string }
type Options = {
  rev: number
  fiat: Pick<Currency, 'code' | 'name' | 'en'>[]
  suggestions: Candidate[]
  local: Local[]
}
type Draft = { current?: Currency; source?: Local; options: Options }

export function CurrencyManager() {
  const { state, open } = useBook()
  const [kind, filter] = useState('all'),
    [term, search] = useState(''),
    [editing, edit] = useState<Draft>()
  const { data, error } = useResource<Options>('currencies', state.rev)
  const rows = Object.values(state.currencies).filter(
    (r) =>
      (kind === 'all' || kind === r.kind) &&
      [r.code, r.name, r.en, r.ticker, r.ref, r.issuer]
        .join(' ')
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  )
  const { items, controls, setPage } = usePagination(rows, 20)
  if (!data) return <Loading error={error} />
  return (
    <>
      <PageLayout page="currencies">
        <Module id="filter" label={tx('搜索与添加币种')}>
          <Panel
            title={tx('币种目录')}
            action={
              <button className="btn primary" onClick={() => edit({ options: data })}>
                <Plus size={16} />
                {tx('添加币种')}
              </button>
            }
          >
            <div className="catalogFilters">
              <Tabs
                items={{ all: '全部', fx: '法币', coin: 'Crypto' }}
                value={kind}
                onChange={(v) => {
                  filter(v)
                  setPage(0)
                }}
              />
              <div className="search">
                <Search size={16} />
                <input
                  aria-label={tx('搜索币种')}
                  type="search"
                  placeholder={tx('代码、名称或行情标识')}
                  value={term}
                  onChange={(e) => {
                    search(e.target.value)
                    setPage(0)
                  }}
                />
              </div>
            </div>
          </Panel>
        </Module>
        <Module id="catalog" label={tx('币种目录')}>
          <section className="panel" aria-label={tx('币种目录')}>
            <div className="currencyGrid">
              <div className="currencyRow currencyLabels">
                <span>{tx('币种')}</span>
                <span>{tx('名称')}</span>
                <span>{tx('行情方式')}</span>
                <span>{tx('状态')}</span>
                <span />
              </div>
              {items.map((r) => (
                <div key={r.id} className="currencyRow">
                  <div>
                    <b>{r.code}</b>
                    <small>{r.kind === 'fx' ? tx('法币') : 'Crypto'}</small>
                  </div>
                  <div>
                    {isEnglish() ? r.en : r.name}
                    {!r.builtin && (r.ref || r.issuer) && (
                      <small>{[r.ref, r.issuer].filter(Boolean).join(' · ')}</small>
                    )}
                  </div>
                  <div>
                    {r.code === 'CNY' ? tx('基础货币') : r.auto ? tx('自动') : tx('手动')}
                    {r.code !== 'CNY' && (
                      <small>
                        {r.kind === 'coin' ? 'USD' : 'CNY'}
                        {r.enabled && !state.current.prices[r.code] && (
                          <button
                            className="link quoteShortcut"
                            onClick={() => open({ type: 'price', symbol: r.code })}
                          >
                            {tx('补价')}
                          </button>
                        )}
                      </small>
                    )}
                  </div>
                  <div>
                    <Tag kind={r.enabled ? 'ok' : ''}>{r.enabled ? tx('已启用') : tx('已停用')}</Tag>
                  </div>
                  <div>
                    {!['USD', 'CNY'].includes(r.code) ? (
                      <FlatAction
                        label={tx('编辑币种 {0}', r.code)}
                        icon={Pencil}
                        onClick={() => edit({ current: r, options: data })}
                      />
                    ) : (
                      <LockKeyhole size={15} className="muted" aria-label={tx('基础计价单位')} />
                    )}
                  </div>
                </div>
              ))}
            </div>
            {!rows.length && <Empty title={tx('没有匹配的币种')} />}
            {controls}
          </section>
        </Module>
        {!!data.local.length && (
          <Module id="local" label={tx('专项自定义代币')}>
            <Panel title={tx('专项自定义代币')}>
              {data.local.map((t) => (
                <div key={t.section + '-' + t.symbol} className="pair">
                  <span>
                    <b>{t.symbol}</b>
                    <small>{t.name}</small>
                  </span>
                  <button className="link" onClick={() => edit({ options: data, source: t })}>
                    {tx('升级为全局币种')}
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              ))}
            </Panel>
          </Module>
        )}
      </PageLayout>
      {editing && <CurrencyDialog {...editing} close={() => edit(undefined)} />}
    </>
  )
}

function CurrencyDialog({ current, source, options, close }: Draft & { close: () => void }) {
  const { state, mutate } = useBook()
  const task = useTask()
  const lookup = useTask()
  const fiat = options.fiat.filter((f) => !state.currencies[f.code] || current?.code === f.code)
  const [mode, choose] = useState(
    source || current?.kind === 'coin' ? 'coin' : current || fiat.length ? 'fx' : 'coin',
  )
  const [code, setCode] = useState(current?.code ?? source?.symbol ?? fiat[0]?.code ?? '')
  const [custom, setCustom] = useState(false)
  const [name, setName] = useState(current?.name ?? source?.symbol ?? fiat[0]?.name ?? '')
  const [issuer, setIssuer] = useState(current?.issuer ?? '')
  const [query, search] = useState(source?.symbol ?? current?.code ?? '')
  const [results, found] = useState<Candidate[]>()
  const [candidate, match] = useState<Candidate | undefined>(current?.ref ? current : undefined)
  const [auto, subscribe] = useState(current?.auto ?? false)
  const [stable, mark] = useState(current?.stable ?? false)
  const [enabled, toggle] = useState(current?.enabled ?? true)
  const [sections, select] = useState(source ? [source.section] : [])
  const [confirm, agree] = useState(false),
    [keepPrice, keep] = useState('')
  const local = options.local.filter((t) => t.symbol === source?.symbol)
  const quoted = local.filter((t) => sections.includes(t.section) && t.price)
  const multiple = new Set(quoted.map((t) => t.on + '/' + t.price)).size > 1
  const knownFx = options.fiat.some((f) => f.code === code)
  const available = mode === 'fx' ? knownFx : !!candidate
  const choices =
    results ??
    options.suggestions.filter((c) =>
      [c.ticker, c.name, c.ref].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )
  const taken = !!state.currencies[code] && !current
  const collides = options.local.some((t) => t.symbol === code && (!source || !sections.includes(t.section)))
  const blocked = !!current?.builtin
  const addFiat = mode === 'fx' && !current
  const canSubscribe = enabled && !blocked && available
  useWindowGuard(true)
  function currency(s: string) {
    setCode(s)
    setName(fiat.find((f) => f.code === s)?.name ?? '')
    subscribe(false)
  }
  async function lookupCoin() {
    const r = await api<{ matches: Candidate[] }>('currencies/search', { query, confirm: true })
    found(r.matches)
  }
  function pick(r: Candidate) {
    match(r)
    subscribe(false)
    if (!current && !source) setCode(r.ticker)
    if (!current) setName(r.name)
  }
  const preset = current || fiat.find((f) => f.code === code)
  const displayName = isEnglish() && preset && name === preset.name ? preset.en : name
  async function save() {
    await mutate(
      'currency',
      {
        rev: options.rev,
        id: current?.id,
        code,
        kind: mode,
        name,
        issuer,
        enabled,
        auto: enabled && available && auto,
        stable,
        ref: candidate?.ref ?? '',
        ticker: candidate?.ticker ?? code,
        source: source?.symbol,
        sections,
        confirm,
        keepPrice,
      },
      source ? tx('已升级为全局币种') : current ? tx('已保存币种') : tx('已添加币种'),
    )
    close()
  }
  return (
    <Dialog title={source ? tx('升级为全局币种') : current ? tx('编辑币种') : tx('添加币种')} close={close}>
      <form className="stack currencyForm" onSubmit={task.submit(save)}>
        {!current && !source && (
          <Tabs
            items={{ fx: '法币', coin: 'Crypto' }}
            value={mode}
            onChange={(k) => {
              if (k === mode) return
              choose(k)
              setCustom(!fiat.length)
              match(undefined)
              search('')
              found(undefined)
              currency(k === 'fx' ? (fiat[0]?.code ?? '') : '')
              setIssuer('')
              mark(false)
            }}
          />
        )}
        {mode === 'coin' && !candidate && (
          <details className="coinSource" open={!current && !source}>
            <summary>{tx('匹配行情来源')}</summary>
            <div className="catalogFilters">
              <input
                type="search"
                aria-label={tx('搜索公开代币')}
                value={query}
                placeholder="AVAX"
                maxLength={50}
                disabled={lookup.pending}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
                onChange={(e) => {
                  search(e.target.value)
                  found(undefined)
                }}
              />
              <button
                type="button"
                className="btn"
                disabled={!query.trim() || state.market.offline || lookup.pending}
                onClick={() => lookup.run(lookupCoin)}
              >
                <Globe2 size={16} />
                {lookup.pending ? tx('搜索中…') : tx('联网搜索')}
              </button>
            </div>
            <small>
              {state.market.offline
                ? tx('离线模式仅显示本机目录')
                : tx('联网搜索只向 CoinGecko 发送上方关键词。')}
            </small>
            {lookup.alert}
            <div className="coinMatches">
              {choices.map((r) => (
                <button
                  key={r.ref}
                  type="button"
                  disabled={Object.values(state.currencies).some((c) => c.ref === r.ref)}
                  onClick={() => pick(r)}
                >
                  <b>{r.ticker}</b>
                  <span>
                    {r.name}
                    <small>{r.ref}</small>
                  </span>
                </button>
              ))}
              {!choices.length && <small>{tx('未找到匹配项，可手动填写下方信息。')}</small>}
            </div>
          </details>
        )}
        {candidate && (
          <div className="pair coinSelection">
            <span>
              {candidate.ticker} · {candidate.name}
              <small>{candidate.ref}</small>
            </span>
            {!current?.ref && (
              <button
                className="link"
                type="button"
                onClick={() => {
                  match(undefined)
                  subscribe(false)
                }}
              >
                {tx('解除选择')}
              </button>
            )}
          </div>
        )}
        <div className="formGrid">
          {addFiat && (
            <Field label={tx('法币目录')} wide={custom}>
              <Select
                values={{
                  ...Object.fromEntries(
                    fiat.map((r) => [r.code, r.code + ' · ' + (isEnglish() ? r.en : r.name)]),
                  ),
                  custom: tx('自定义法币'),
                }}
                value={custom ? 'custom' : code}
                onChange={(k) => {
                  setCustom(k === 'custom')
                  currency(k === 'custom' ? '' : k)
                }}
              />
            </Field>
          )}
          {(!addFiat || custom) && (
            <Field label={tx('币种代码')}>
              <input
                value={code}
                required
                maxLength={mode === 'fx' ? 3 : 16}
                disabled={!!current}
                onChange={(e) => setCode(e.target.value.toUpperCase().trim())}
              />
            </Field>
          )}
          <Field label={tx('币种名称')}>
            <input
              required
              value={displayName}
              maxLength={120}
              disabled={blocked}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {mode === 'coin' && !blocked && (
            <Field wide label={tx('发行方或合约（选填）')}>
              <input value={issuer} maxLength={160} onChange={(e) => setIssuer(e.target.value)} />
            </Field>
          )}
        </div>
        {(taken || collides) && (
          <Note warn>
            {taken ? tx('代码已存在，请另设独立代码') : tx('有同名专项代币，请先选择合并范围或另设代码')}
          </Note>
        )}
        {source && (
          <div className="stack compact">
            <b>{tx('升级范围')}</b>
            {local.map((t) => (
              <label className="check" key={t.section}>
                <input
                  type="checkbox"
                  checked={sections.includes(t.section)}
                  disabled={source.section === t.section}
                  onChange={(e) => {
                    select(
                      e.target.checked ? [...sections, t.section] : sections.filter((k) => k !== t.section),
                    )
                    agree(false)
                    keep('')
                  }}
                />
                {t.name} · {t.symbol} {t.price ? ' · $' + t.price + ' · ' + t.on : ''}
              </label>
            ))}
            {multiple && (
              <Field label={tx('保留哪份报价')}>
                <Select
                  values={{
                    '': tx('请选择'),
                    ...Object.fromEntries(
                      quoted.map((t) => [t.section, t.name + ' · $' + t.price + ' · ' + t.on]),
                    ),
                  }}
                  value={keepPrice}
                  onChange={keep}
                />
              </Field>
            )}
            <label className="check">
              <input type="checkbox" required checked={confirm} onChange={(e) => agree(e.target.checked)} />
              {tx('确认所选代币为同一资产，交易沿用新代码')}
            </label>
          </div>
        )}
        <div className="currencyOptions">
          {current && (
            <label className="check">
              <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
              {tx('启用此币种')}
            </label>
          )}
          {mode === 'coin' && !blocked && (
            <label className="check">
              <input type="checkbox" checked={stable} onChange={(e) => mark(e.target.checked)} />
              {tx('标记为稳定币（仅用于分组）')}
            </label>
          )}
          {canSubscribe && (
            <label className="check">
              <input type="checkbox" checked={auto} onChange={(e) => subscribe(e.target.checked)} />
              {tx('开启联网报价')}
            </label>
          )}
          {canSubscribe && (
            <small>
              {mode === 'fx' ? 'Frankfurter' : 'DefiLlama'} · {candidate?.ref ?? code}{' '}
              {tx('· 仅发送公开标识，可能透露关注的币种。')}
            </small>
          )}
        </div>
        {!enabled && <Note warn>{tx('停用后无法用于新记录，已有持仓和历史数据保留。')}</Note>}
        {task.alert}
        <Actions
          cancel={close}
          label={source ? tx('确认升级') : current ? tx('保存币种') : tx('确认添加')}
          disabled={
            lookup.pending || taken || collides || (!!source && (!confirm || (multiple && !keepPrice)))
          }
        >
          <div className="currencyUnit">
            <small>{tx('报价单位')}</small>
            <b>
              {code || '—'} / {mode === 'fx' ? 'CNY' : 'USD'} ·{' '}
              {(available && auto) || blocked ? tx('自动') : tx('手动')}
            </b>
          </div>
        </Actions>
      </form>
    </Dialog>
  )
}
