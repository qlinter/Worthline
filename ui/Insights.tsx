import { useState } from 'react'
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
  cash,
  fmt,
  fx,
  useBook,
  useTask,
} from './shared'

export function CashSummary() {
  const {
    state: { analysis: a, current: v },
    go,
  } = useBook()
  const frozen = a.layers['受限或在途'] || '0'
  const ratio = +v.assets ? (Number(a.layers['非流动资产'] || 0) / +v.assets) * 100 : null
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
            <div>
              <small>30 天内可用</small>
              <strong>{cash(a.available['30'])}</strong>
            </div>
            <div>
              <small>90 天内可用</small>
              <strong>{cash(a.available['90'])}</strong>
            </div>
          </>
        )}
        <div>
          <small>受限及在途</small>
          <strong>{cash(frozen)}</strong>
        </div>
        <div>
          <small>非流动资产占比</small>
          <strong>{ratio === null ? '—' : fmt(ratio, 1) + '%'}</strong>
        </div>
      </div>
      <small>
        {v.scope === 'edu' ? '教育基金不计入自由现金。' : '可用金额含确认可收回的资金，未扣未来支出。'}
        {!!v.missing.length && '缺价项未计入。'}
      </small>
    </section>
  )
}

function Settings({ close }: { close: () => void }) {
  const { state, mutate } = useBook()
  const [p, set] = useState(state.analysis.prefs)
  const task = useTask()
  return (
    <Dialog
      title="汇率与提醒设置"
      close={close}
      desc="每 1 单位外币可兑换的人民币金额。留空沿用当前有效报价，固定汇率只用于对照。"
    >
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
  const { state, scope, open } = useBook()
  const { prefs, fixed } = state.analysis
  const [mode, pick] = useState('live')
  const reports = state.reports.filter((r) => r.scope === scope && r.current)
  const snap = reports.find((r) => r.id === mode)
  const v = state.current
  const configured = Object.keys(prefs.fx).length > 0
  return (
    <Panel
      className="valuation"
      title="净资产估值"
      action={
        <div className="row wrap">
          <button className="link" onClick={settings}>
            <SlidersHorizontal size={16} />
            汇率与提醒设置
          </button>
          <Select
            name="估值方式"
            values={{
              live: '实时行情',
              fixed: '固定汇率对照',
              ...Object.fromEntries(
                reports.map((r) => [
                  r.id,
                  '冻结 · ' + r.on + ' ' + (r.kind === 'month' ? '月末' : '时点') + ' v' + r.version,
                ]),
              ),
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
                ? '已冻结净资产'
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
              <strong>{cash(configured ? fixed.diff : null, 2, true)}</strong>
            </div>
          </>
        )}
        {snap && (
          <button className="link" onClick={() => open({ type: 'snapshot', id: snap.id })}>
            查看冻结报表
          </button>
        )}
      </div>
      <p className="small">
        {mode === 'fixed'
          ? configured
            ? '已固定 ' +
              Object.entries(prefs.fx)
                .map(([k, v]) => k + ' ' + v)
                .join(' · ') +
              '。其他币种沿用当前报价。' +
              (fixed.missing.length ? ' 缺少 ' + fixed.missing.join('、') + ' 报价。' : '')
            : '请在「汇率与提醒设置」填写对照汇率。'
          : snap
            ? '冻结金额取自确认报表。'
            : '优先使用有效的手动报价，缺少实时报价时可沿用缓存。'}
        {mode !== 'live' && ' 对照金额不改变下方分析和账本。'}
      </p>
    </Panel>
  )
}

function Distribution({ digital = false }: { digital?: boolean }) {
  const { state, open } = useBook()
  const options = digital
    ? ['数字币种', '保管位置', '网络']
    : ['机构', '地区', '币种', '托管方式', '流动性', '用途']
  const [dim, choose] = useState(options[0])
  const { groups, prefs } = state.analysis
  const rows = groups[dim] || []
  const index = new Map(state.current.lines.map((p) => [p.id, p]))
  const known = (groups['机构'] || []).filter((b) => b.name !== '未填机构' && Number(b.amount) > 0)
  const top = known.slice(0, 5)
  const flagged = known.filter((r) => +r.percent >= +prefs.limit)
  return (
    <Panel
      title={digital ? '数字资产穿透' : '资产分布'}
      action={
        <Select name={digital ? '数字资产维度' : '分布维度'} value={dim} values={options} onChange={choose} />
      }
    >
      {dim === '机构' && top.length > 0 && (
        <div className="insightStats">
          <div>
            <small>最大机构 · {top[0].name}</small>
            <strong>{fmt(top[0].percent, 1)}%</strong>
          </div>
          <div>
            <small>前 {top.length} 家已填机构合计</small>
            <strong>
              {fmt(
                top.reduce((n, r) => n + Number(r.percent), 0),
                1,
              )}
              %
            </strong>
          </div>
        </div>
      )}
      {dim === '机构' && flagged.length > 0 && (
        <Note warn>
          {flagged.map((x) => x.name).join('、')} 达到 {prefs.limit}% 的集中度提醒线。
        </Note>
      )}
      <p className="small">
        {digital ? '合并估值不推算代币数量。' : '占比按已计价资产计算，不含负债。'}
        {dim === '用途' && '划拨份额单列，展开显示账本内的账户值。'}
      </p>
      {!rows.length && <Empty title={digital ? '暂无数字资产' : '暂无资产'} />}
      {rows.map((r) => (
        <details className="bucket" key={dim + r.name}>
          <summary>
            <div className="row spaced wrap">
              <b>
                {r.name} · {r.ids.length}
              </b>
              <span>{r.unit && <UnitAmount value={r.quantity} unit={r.unit} />}</span>
            </div>
            <div className="row spaced wrap">
              <span>
                {r.missing === r.ids.length ? '待补行情' : cash(r.amount)}{' '}
                {!!r.missing && ' · ' + r.missing + ' 项缺价'}
              </span>
              <b>{r.missing === r.ids.length ? '—' : fmt(r.percent, 1) + '%'}</b>
            </div>
            <div className="progressBar">
              <i style={{ width: r.percent + '%' }} />
            </div>
          </summary>
          {r.ids.map((id) => {
            const p = index.get(id)!
            return (
              <button
                key={id}
                disabled={p.transit}
                className="pair textBtn"
                onClick={() => open({ type: 'detail', id })}
              >
                <span>
                  {p.name}
                  <small>
                    {p.institution} · {p.network || p.unit}
                  </small>
                </span>
                <b>{cash(p.cny)}</b>
              </button>
            )
          })}
        </details>
      ))}
    </Panel>
  )
}

export function Checks() {
  const { state, open, go } = useBook()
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
      {!rows.length && <p className="positive">未发现异常</p>}
      {rows
        .filter((x) => selected === '全部' || x.kind === selected)
        .slice(0, selected === '全部' && !all ? 5 : undefined)
        .map((r, i) => (
          <div key={i} className="row wrap auditRow">
            <Tag kind="warn">{r.kind}</Tag>
            <div className="grow">
              <b>{r.name}</b>
              <small>{r.reason}</small>
            </div>
            <button
              className="link"
              onClick={() => (r.kind === '行情' ? go('markets') : open({ type: 'position', id: r.id }))}
            >
              {r.kind === '行情' ? '检查报价' : '核对账户'}
            </button>
          </div>
        ))}
      {selected === '全部' && rows.length > 5 && (
        <button className="link" onClick={() => expand(!all)}>
          {all ? '收起检查结果' : '查看全部 ' + rows.length + ' 项'}
        </button>
      )}
      <details className="calculation">
        <summary>检查规则</summary>
        <p className="small">
          原币余额或数量环比达到 {state.analysis.prefs.change}%、从零转正或连续 45
          天未核对等情况会提示，不自动改账。
        </p>
      </details>
    </Panel>
  )
}

export function Insights() {
  const { state } = useBook()
  const [edit, set] = useState(false)
  const v = state.current
  return (
    <div className="stack insightPage">
      {(!!v.missing.length || !!v.stale.length || !!v.pendingOwners.length) && (
        <Note warn>
          {!!v.missing.length && '缺价项未纳入分布。'} {!!v.stale.length && '部分报价延迟。'}{' '}
          {!!v.pendingOwners.length && '存在待核归属，金额仅供试算。'}
        </Note>
      )}
      <Valuation settings={() => set(true)} />
      <Checks />
      <div className="split">
        <Distribution />
        <Distribution digital />
      </div>
      {edit && <Settings close={() => set(false)} />}
    </div>
  )
}
