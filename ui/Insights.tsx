import { countLabel, notice, tx } from './i18n'
import { systemChoices, groupLabel } from './displayLabels'
import { cash, percentText, storedPercent, qty } from './amounts'
import { currentReports, reportOptions } from './reports'
import { FlatAction } from './FlatAction'
import { useState } from 'react'
import { HealthPanel, RiskPage } from './Risk'
import { ScenarioPage } from './Scenario'
import { useAnalysis, type Health } from './analysis'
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
  Tabs,
  Tag,
  UnitAmount,
  marketSymbols,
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
          {tx(label)}
          {enabled && <ChevronRight size={13} aria-hidden />}
        </small>
        <strong>{value}</strong>
      </button>
    )
  }
  return (
    <section className="panel insightBox">
      <div className="row spaced wrap">
        <h2>{tx('资金可用性')}</h2>
        <button className="link" onClick={() => go('insights')}>
          {tx('数据检查 ·')} {a.checks.length} {countLabel(a.checks.length, '项')} <ChevronRight size={14} />
        </button>
      </div>
      <div className="insightStats">
        {v.scope !== 'edu' && (
          <>
            {[30, 90].map((days) => (
              <div key={days}>
                {metric(
                  tx('{0} 天内可用', days),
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
      {!!v.missing.length && <small className="negative">{tx('缺价项未计入')}</small>}
    </section>
  )
}

function Settings({ close }: { close: () => void }) {
  const { state, mutate } = useBook()
  const [p, set] = useState(state.analysis.prefs)
  const task = useTask()
  return (
    <Dialog title={tx('汇率与提醒设置')} close={close} desc={tx('每单位外币折合人民币 · 仅供对照')}>
      <form
        onSubmit={task.submit(async () => {
          await mutate('analysis', p, tx('对照汇率与检查阈值已保存'))
          close()
        })}
      >
        <div className="formGrid">
          {marketSymbols(state, 'fx', true)
            .filter((k) => state.currencies[k].enabled || k in p.fx)
            .map((k) => (
              <Field key={k} label={k + ' / CNY'}>
                <input
                  inputMode="decimal"
                  value={p.fx[k] || ''}
                  placeholder={state.current.prices[k]?.price || tx('沿用行情')}
                  onChange={(e) => set({ ...p, fx: { ...p.fx, [k]: e.target.value } })}
                />
              </Field>
            ))}
          <button className="link" type="button" onClick={() => set({ ...p, fx: {} })}>
            {tx('清空固定汇率')}
          </button>
          <Field label={tx('原币环比提醒 (%)')}>
            <input
              required
              inputMode="decimal"
              value={p.change}
              onChange={(e) => set({ ...p, change: e.target.value })}
            />
          </Field>
          <Field label={tx('单一机构占比提醒 (%)')}>
            <input
              required
              inputMode="decimal"
              value={p.limit}
              onChange={(e) => set({ ...p, limit: e.target.value })}
            />
          </Field>
        </div>
        {task.alert}
        <Actions label={tx('保存设置')} cancel={close} />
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
      title={tx('净资产估值')}
      action={
        <div className="row wrap valuationModes" data-source={snap ? 'report' : mode}>
          <FlatAction icon={SlidersHorizontal} label={tx('汇率与提醒设置')} onClick={settings} />
          <Select
            name={tx('估值方式')}
            values={{
              live: tx('实时行情'),
              fixed: tx('固定汇率对照'),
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
              ? tx('固定汇率净资产')
              : snap
                ? tx('报表净资产')
                : v.missing.length
                  ? tx('已覆盖净资产')
                  : tx('实时净资产')}
          </small>
          <strong>{cash(mode === 'fixed' ? (configured ? fixed.net : null) : (snap?.net ?? v.net))}</strong>
        </div>
        {mode === 'live' && (
          <>
            <div>
              <small>
                {tx('总资产')}
                {v.missing.length > 0 && tx(' · 已覆盖')}
              </small>
              <strong>{cash(v.assets)}</strong>
            </div>
            <div>
              <small>
                {tx('总负债')}
                {v.missing.length > 0 && tx(' · 已覆盖')}
              </small>
              <strong>{cash(v.debts)}</strong>
            </div>
          </>
        )}
        {mode === 'fixed' && (
          <>
            <div>
              <small>{tx('当前行情净资产')}</small>
              <strong>{cash(v.missing.length ? null : v.net)}</strong>
            </div>
            <div>
              <small>{tx('固定减实时')}</small>
              <strong>{cash(configured ? fixed.diff : null, true)}</strong>
            </div>
          </>
        )}
        {snap && (
          <button className="link" onClick={() => open({ type: 'snapshot', id: snap.id })}>
            {tx('查看报表')}
          </button>
        )}
      </div>
      {mode === 'fixed' && (
        <p className="small">
          {configured
            ? tx(
                '固定汇率 · {0}',
                Object.entries(prefs.fx)
                  .map(([k, v]) => k + ' ' + qty(v, 2))
                  .join(' · '),
              ) + (fixed.missing.length ? tx(' · 缺价 {0}', fixed.missing.join(tx('、'))) : '')
            : tx('请先设置对照汇率')}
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
      title={digital ? tx('Crypto 穿透') : tx('资产分布')}
      action={
        <Select
          name={digital ? tx('crypto 维度') : tx('分布维度')}
          value={dim}
          values={systemChoices(options)}
          onChange={choose}
        />
      }
    >
      {dim === '机构' && top.length > 0 && (
        <div className="insightStats">
          <div>
            <small>
              {tx('最大机构 ·')} {top[0].name}
            </small>
            <strong>{percentText(top[0].percent)}</strong>
          </div>
          <div>
            <small>
              {tx('前')} {top.length} {tx('家已填机构合计')}
            </small>
            <strong>{percentText(top.reduce((n, r) => n + Number(r.percent), 0))}</strong>
          </div>
        </div>
      )}
      {dim === '机构' && flagged.length > 0 && (
        <Note warn>
          {flagged.map((x) => x.name).join(tx('、'))} {tx('达到')} {storedPercent(prefs.limit)}{' '}
          {tx('的集中度提醒线。')}
        </Note>
      )}

      {!rows.length && <Empty title={digital ? tx('暂无 Crypto') : tx('暂无资产')} />}
      {rows.map((r) => {
        const focus = missingField(dim, r.name)
        const zero = focus ? r.ids.filter((id) => !hasAssetValue(index.get(id)!)).length : 0
        return (
          <details className="bucket" key={dim + (r.key ?? r.name)}>
            <summary>
              <div className="row spaced wrap">
                <b>
                  {groupLabel(state, dim, r.name, r.key)}
                  {r.key === '教育基金' && rows.some((item) => item !== r && item.name === r.name)
                    ? tx('（划拨）')
                    : ''}{' '}
                  · {r.ids.length - zero}
                  {zero > 0 && (
                    <span className="muted">
                      {' '}
                      {tx('· 另有')} {zero} {tx('项零余额')}
                    </span>
                  )}
                </b>
                <span>{r.unit && <UnitAmount value={r.quantity} unit={r.unit} />}</span>
              </div>
              <div className="row spaced wrap">
                <span>
                  {r.missing === r.ids.length ? tx('待补行情') : cash(r.amount)}{' '}
                  {!!r.missing && tx(' · {0} 项缺价', r.missing)}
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
      title={tx('数据检查 · {0}', rows.length)}
      action={
        rows.length > 0 && (
          <Select name={tx('检查类型')} values={systemChoices(options)} value={selected} onChange={show} />
        )
      }
    >
      <ReportLookup initial={source} />
      {!rows.length && <p className="positive">{tx('未发现异常')}</p>}
      {rows
        .filter((x) => selected === '全部' || x.kind === selected)
        .slice(0, selected === '全部' && !all ? 3 : undefined)
        .map((r, i) => (
          <div key={i} className="row wrap auditRow">
            <Tag kind="warn">{tx(r.kind)}</Tag>
            <div className="grow">
              <b>{r.name}</b>
              <small>{notice(r.reason)}</small>
            </div>
            <IssueActions id={r.id} quotes={r.quotes} focus={r.focus} />
          </div>
        ))}
      {selected === '全部' && rows.length > 3 && (
        <button className="link" onClick={() => expand(!all)}>
          {all ? tx('收起检查结果') : tx('查看全部 {0} 项', rows.length)}
        </button>
      )}
    </Panel>
  )
}

export function Insights({ source }: { source?: string }) {
  const { state } = useBook()
  const [edit, set] = useState(false)
  const [tab, choose] = useState('overview'),
    [days, setDays] = useState(30)
  const { data, error } = useAnalysis<Health>(tab === 'scenario' ? null : { mode: 'health', days })
  const v = state.current
  return (
    <div className="stack insightPage">
      <div className="analysisTabs">
        <Tabs
          items={{ overview: '资产概况', risk: '结构与风险', scenario: '情景模拟' }}
          value={tab}
          onChange={choose}
        />
      </div>
      {(!!v.missing.length || !!v.stale.length) && (
        <Note warn>
          {!!v.missing.length && tx('缺价项未纳入分布。')} {!!v.stale.length && tx('部分报价延迟。')}{' '}
        </Note>
      )}
      {tab === 'scenario' ? (
        <ScenarioPage key={v.scope} />
      ) : tab === 'risk' ? (
        <RiskPage data={data} error={error} />
      ) : (
        <PageLayout key="default" page="insights">
          <Module id="valuation" label={tx('净资产估值')}>
            <Valuation settings={() => set(true)} />
          </Module>
          <Module id="health" label={tx('资产负债指标')}>
            <HealthPanel data={data} error={error} days={days} setDays={setDays} />
          </Module>
          <Module id="checks" label={tx('数据检查')}>
            <Checks source={source} />
          </Module>
          <Module id="distribution" label={tx('资产分布')} pair="distribution">
            <Distribution />
          </Module>
          <Module id="crypto" label={tx('Crypto 穿透')} pair="distribution">
            <Distribution digital />
          </Module>
        </PageLayout>
      )}
      {edit && <Settings close={() => set(false)} />}
    </div>
  )
}
