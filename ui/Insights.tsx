import { cash, percentText, storedPercent, qty } from './amounts'
import { currentReports, reportOptions } from './reports'
import { FlatAction } from './FlatAction'
import { useState } from 'react'
import { IssueActions, ReportLookup } from './ReportLookup'
import { missingField, fieldActions, hasAssetValue } from './reportSources'
import { Module, PageLayout } from './PageLayout'
import { ChevronRight, SlidersHorizontal } from 'lucide-react'
import {
  Actions,
  Dialog,
  Empty,
  Field,
  Note,
  Panel,
  Select,
  Tag,
  UnitAmount,
  fx,
  useBook,
  useTask,
} from './shared'

export function CashSummary() {
  const {
    state: { analysis: a, current: v },
    go,
  } = useBook()
  const layer = (name: string) => a.groups['流动性']?.find((row) => row.name === name)
  const frozen = layer('受限或在途')
  const ratio = layer('非流动资产')?.percent
  function metric(label: string, source: string, value: string, enabled: boolean) {
    return (
      <button className="sourceMetric" disabled={!enabled} onClick={() => go('insights', source)}>
        <small>
          {label}
          {enabled && <ChevronRight size={13} aria-hidden />}
        </small>
        <strong>{value}</strong>
      </button>
    )
  }
  return (
    <section className="panel insightBox">
      <div className="row spaced wrap">
        <h2>资金可用性</h2>
        <button className="link" onClick={() => go('insights')}>
          数据检查 · {a.checks.length} 项 <ChevronRight size={14} />
        </button>
      </div>
      <div className="insightStats">
        {v.scope !== 'edu' && (
          <>
            {[30, 90].map((days) => (
              <div key={days}>
                {metric(
                  days + ' 天内可用',
                  days + ' 天可用',
                  cash(a.available[days]),
                  a.availableParts.some((p) => p.wait <= days),
                )}
              </div>
            ))}
          </>
        )}
        <div>
          {metric('受限及在途', '受限或在途', cash(frozen?.amount || '0'), Number(frozen?.percent) > 0)}
        </div>
        <div>
          {metric(
            '非流动资产占比',
            '非流动资产',
            v.lines.some((p) => p.sign > 0 && Number(p.cny) > 0) ? percentText(ratio || 0) : '—',
            Number(ratio) > 0,
          )}
        </div>
      </div>
      {!!v.missing.length && <small className="negative">缺价项未计入</small>}
    </section>
  )
}

function Settings({ close }: { close: () => void }) {
  const { state, mutate } = useBook()
  const [p, set] = useState(state.analysis.prefs)
  const task = useTask()
  return (
    <Dialog title="汇率与提醒设置" close={close} desc="每单位外币折合人民币 · 仅供对照">
      <form
        onSubmit={task.submit(async () => {
          await mutate('analysis', p, '对照汇率与检查阈值已保存')
          close()
        })}
      >
        <div className="formGrid">
          {fx.map((k) => (
            <Field key={k} label={k + ' / CNY'}>
              <input
                inputMode="decimal"
                value={p.fx[k] || ''}
                placeholder={state.current.prices[k]?.price || '沿用行情'}
                onChange={(e) => set({ ...p, fx: { ...p.fx, [k]: e.target.value } })}
              />
            </Field>
          ))}
          <button className="link" type="button" onClick={() => set({ ...p, fx: {} })}>
            清空固定汇率
          </button>
          <Field label="原币环比提醒 (%)">
            <input
              required
              inputMode="decimal"
              value={p.change}
              onChange={(e) => set({ ...p, change: e.target.value })}
            />
          </Field>
          <Field label="单一机构占比提醒 (%)">
            <input
              required
              inputMode="decimal"
              value={p.limit}
              onChange={(e) => set({ ...p, limit: e.target.value })}
            />
          </Field>
        </div>
        {task.alert}
        <Actions label="保存设置" cancel={close} />
      </form>
    </Dialog>
  )
}

function Valuation({ settings }: { settings: () => void }) {
  const { state, open } = useBook()
  const { prefs, fixed } = state.analysis
  const [mode, pick] = useState('live')
  const reports = currentReports(state)
  const snap = reports.find((r) => r.id === mode)
  const v = state.current
  const configured = Object.keys(prefs.fx).length > 0
  return (
    <Panel
      className="valuation"
      title="净资产估值"
      action={
        <div className="row wrap valuationModes" data-source={snap ? 'report' : mode}>
          <FlatAction icon={SlidersHorizontal} label="汇率与提醒设置" onClick={settings} />
          <Select
            name="估值方式"
            values={{
              live: '实时行情',
              fixed: '固定汇率对照',
              ...reportOptions(reports),
            }}
            value={mode}
            onChange={pick}
          />
        </div>
      }
    >
      <div className="insightStats">
        <div>
          <small>
            {mode === 'fixed'
              ? '固定汇率净资产'
              : snap
                ? '报表净资产'
                : v.missing.length
                  ? '已覆盖净资产'
                  : '实时净资产'}
          </small>
          <strong>{cash(mode === 'fixed' ? (configured ? fixed.net : null) : (snap?.net ?? v.net))}</strong>
        </div>
        {mode === 'live' && (
          <>
            <div>
              <small>总资产{v.missing.length > 0 && ' · 已覆盖'}</small>
              <strong>{cash(v.assets)}</strong>
            </div>
            <div>
              <small>总负债{v.missing.length > 0 && ' · 已覆盖'}</small>
              <strong>{cash(v.debts)}</strong>
            </div>
          </>
        )}
        {mode === 'fixed' && (
          <>
            <div>
              <small>当前行情净资产</small>
              <strong>{cash(v.missing.length ? null : v.net)}</strong>
            </div>
            <div>
              <small>固定减实时</small>
              <strong>{cash(configured ? fixed.diff : null, true)}</strong>
            </div>
          </>
        )}
        {snap && (
          <button className="link" onClick={() => open({ type: 'snapshot', id: snap.id })}>
            查看报表
          </button>
        )}
      </div>
      {mode === 'fixed' && (
        <p className="small">
          {configured
            ? '固定汇率 · ' +
              Object.entries(prefs.fx)
                .map(([k, v]) => k + ' ' + qty(v, 2))
                .join(' · ') +
              (fixed.missing.length ? ' · 缺价 ' + fixed.missing.join('、') : '')
            : '请先设置对照汇率'}
        </p>
      )}
    </Panel>
  )
}

function Distribution({ digital = false }: { digital?: boolean }) {
  const { state, open } = useBook()
  const options = digital
    ? ['数字币种', '保管位置', '网络']
    : ['机构', '地区', '币种', '托管方式', '流动性', '资金限制']
  const [dim, choose] = useState(options[0])
  const { groups, prefs } = state.analysis
  const rows = groups[dim] || []
  const index = new Map(state.current.lines.map((p) => [p.id, p]))
  const known = (groups['机构'] || []).filter((b) => b.name !== '未填机构' && Number(b.amount) > 0)
  const top = known.slice(0, 5)
  const flagged = known.filter((r) => +r.percent >= +prefs.limit)
  return (
    <Panel
      title={digital ? 'crypto 穿透' : '资产分布'}
      action={
        <Select name={digital ? 'crypto 维度' : '分布维度'} value={dim} values={options} onChange={choose} />
      }
    >
      {dim === '机构' && top.length > 0 && (
        <div className="insightStats">
          <div>
            <small>最大机构 · {top[0].name}</small>
            <strong>{percentText(top[0].percent)}</strong>
          </div>
          <div>
            <small>前 {top.length} 家已填机构合计</small>
            <strong>{percentText(top.reduce((n, r) => n + Number(r.percent), 0))}</strong>
          </div>
        </div>
      )}
      {dim === '机构' && flagged.length > 0 && (
        <Note warn>
          {flagged.map((x) => x.name).join('、')} 达到 {storedPercent(prefs.limit)} 的集中度提醒线。
        </Note>
      )}

      {!rows.length && <Empty title={digital ? '暂无 crypto' : '暂无资产'} />}
      {rows.map((r) => {
        const focus = missingField(dim, r.name)
        const zero = focus ? r.ids.filter((id) => !hasAssetValue(index.get(id)!)).length : 0
        return (
          <details className="bucket" key={dim + (r.key ?? r.name)}>
            <summary>
              <div className="row spaced wrap">
                <b>
                  {r.name}
                  {r.key === '教育基金' && rows.some((item) => item !== r && item.name === r.name)
                    ? '（划拨）'
                    : ''}{' '}
                  · {r.ids.length - zero}
                  {zero > 0 && <span className="muted"> · 另有 {zero} 项零余额</span>}
                </b>
                <span>{r.unit && <UnitAmount value={r.quantity} unit={r.unit} />}</span>
              </div>
              <div className="row spaced wrap">
                <span>
                  {r.missing === r.ids.length ? '待补行情' : cash(r.amount)}{' '}
                  {!!r.missing && ' · ' + r.missing + ' 项缺价'}
                </span>
                <b>{r.missing === r.ids.length ? '—' : percentText(r.percent)}</b>
              </div>
              <div className="progressBar">
                <i style={{ width: r.percent + '%' }} />
              </div>
            </summary>
            {r.ids.map((id) => {
              const p = index.get(id)!
              return (
                <div className="bucketItem" key={id}>
                  <button
                    disabled={p.transit}
                    className="pair textBtn"
                    onClick={() => open({ type: 'detail', id })}
                  >
                    <span>
                      {p.name}
                      <small>
                        {[state.bookNames[p.book], p.institution, p.network || p.unit]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <b>{cash(r.parts ? r.parts[id] : p.cny)}</b>
                  </button>
                  {focus && !p.transit && (
                    <button className="link" onClick={() => open({ type: 'position', id, focus })}>
                      {fieldActions[focus]}
                    </button>
                  )}
                </div>
              )
            })}
          </details>
        )
      })}
    </Panel>
  )
}

function Checks({ source }: { source?: string }) {
  const { state } = useBook()
  const [filter, show] = useState('全部')
  const rows = state.analysis.checks
  const [all, expand] = useState(false)
  const options = ['全部', ...new Set(rows.map((x) => x.kind))]
  const selected = options.includes(filter) ? filter : '全部'
  return (
    <Panel
      title={'数据检查 · ' + rows.length}
      action={rows.length > 0 && <Select name="检查类型" values={options} value={selected} onChange={show} />}
    >
      <ReportLookup initial={source} />
      {!rows.length && <p className="positive">未发现异常</p>}
      {rows
        .filter((x) => selected === '全部' || x.kind === selected)
        .slice(0, selected === '全部' && !all ? 3 : undefined)
        .map((r, i) => (
          <div key={i} className="row wrap auditRow">
            <Tag kind="warn">{r.kind}</Tag>
            <div className="grow">
              <b>{r.name}</b>
              <small>{r.reason}</small>
            </div>
            <IssueActions id={r.id} quotes={r.quotes} focus={r.focus} />
          </div>
        ))}
      {selected === '全部' && rows.length > 3 && (
        <button className="link" onClick={() => expand(!all)}>
          {all ? '收起检查结果' : '查看全部 ' + rows.length + ' 项'}
        </button>
      )}
    </Panel>
  )
}

export function Insights({ source }: { source?: string }) {
  const { state } = useBook()
  const [edit, set] = useState(false)
  const v = state.current
  return (
    <div className="stack insightPage">
      {(!!v.missing.length || !!v.stale.length) && (
        <Note warn>
          {!!v.missing.length && '缺价项未纳入分布。'} {!!v.stale.length && '部分报价延迟。'}{' '}
        </Note>
      )}
      <PageLayout page="insights">
        <Module id="valuation" label="净资产估值">
          <Valuation settings={() => set(true)} />
        </Module>
        <Module id="checks" label="数据检查">
          <Checks source={source} />
        </Module>
        <Module id="distribution" label="资产分布" pair="distribution">
          <Distribution />
        </Module>
        <Module id="crypto" label="crypto 穿透" pair="distribution">
          <Distribution digital />
        </Module>
      </PageLayout>
      {edit && <Settings close={() => set(false)} />}
    </div>
  )
}
