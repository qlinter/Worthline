import { systemLabels, portfolioName } from './displayLabels'
import { tx } from './i18n'
import { useState } from 'react'
import { ArrowRight, Plus, Pencil, X } from 'lucide-react'
import { Draw, trendAxes } from './Charts'
import { useDark } from './Theme'
import { cash, percentText } from './amounts'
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
  debts,
  tone,
  useBook,
  useTask,
  useWindowGuard,
} from './shared'
import { FlatAction } from './FlatAction'
import { type Health, type Target, useAnalysis } from './analysis'
import { monthNumber } from './reports'
import { DetailDialog } from './Risk'

type Row = {
  id: string
  on: string
  assets: string
  net: string
  debts: string
  cash: string
  available30: string
  available90: string
  institution: string | null
  cashShare: string | null
  drawdown: string | null
  high: string
  peak: string
  gap: boolean
  changed: boolean
  delayed: boolean
  shares: Record<string, Record<string, string | null>>
  labels: Record<string, Record<string, string>>
}
type WindowSummary = {
  start: string
  end: string
  changes: Record<string, string>
  high: string
  low: string
  minCash: string
  averageCash: string
}
export type TimelineData = {
  points: Row[]
  consecutive: number
  rolling: Record<string, WindowSummary>
  years: (WindowSummary & { year: string; fullChange: Record<string, string> | null })[]
}
const figures = {
  assets: '总资产',
  net: '净资产',
  debts: '总负债',
  cash: '自由现金',
  available30: '30 天内可用',
  available90: '90 天内可用',
  cashShare: '自由现金率',
  institution: '最大机构占比',
  drawdown: '距历史高点',
}
const dimensions = {
  category: '资产分类',
  currency: '币种',
  region: '地区',
  institution: '机构',
  liquidity: '流动性',
  special: '专项资产',
}

function HistoryLine({
  data,
  label,
  ratio = false,
}: {
  data: { on: string; id: string; value: string | null; gap?: boolean; changed?: boolean }[]
  label: string
  ratio?: boolean
}) {
  const dark = useDark()
  const { open } = useBook()
  const dots = data.flatMap((p, i) => (i && (p.changed || p.gap) ? [null, p] : [p]))
  const format = ratio ? percentText : cash
  const axes = trendAxes(
    dots.map((x) => x?.on ?? ''),
    dark,
    (s, i) => (dots[i] ? s.slice(0, 7) : '···'),
  )
  return (
    <div className="historyTrend">
      <Draw
        label={label}
        select={(i) => {
          const p = dots[i]
          if (p) open({ type: 'snapshot', id: p.id })
        }}
        option={{
          ...axes,
          yAxis: ratio
            ? { ...axes.yAxis, axisLabel: { ...axes.yAxis.axisLabel, formatter: (v: number) => v + '%' } }
            : axes.yAxis,
          grid: { left: 3, right: 27, top: 16, bottom: 4, containLabel: true },
          tooltip: {
            trigger: 'axis',
            formatter: (items: { dataIndex: number }[]) => {
              const p = dots[items[0]?.dataIndex]
              return p ? p.on + '  ' + format(p.value) : '—'
            },
          },
          series: [
            {
              type: 'line',
              smooth: false,
              connectNulls: false,
              symbol: 'circle',
              symbolSize: dots.length > 50 ? 4 : 7,
              data: dots.map((x) => (x?.value == null ? null : Number(x.value))),
              lineStyle: { width: 2.5 },
              itemStyle: { color: dark ? '#84adff' : '#255ddd' },
            },
          ],
        }}
      />
    </div>
  )
}

export function Series({ points }: { points: Row[] }) {
  const [chosen, select] = useState('assets')
  const key = chosen as keyof typeof figures
  const ratio = ['institution', 'drawdown', 'cashShare'].includes(key)
  const last = points.at(-1)
  return (
    <Panel
      title={tx('月末资产与流动性')}
      action={<Select name={tx('趋势指标')} values={systemLabels(figures)} value={key} onChange={select} />}
    >
      {last && (
        <div className="analysisStats">
          <div>
            <small>
              {last.on} · {tx(figures[key])}
            </small>
            <strong>{ratio ? percentText(last[key]) : cash(last[key])}</strong>
          </div>
          <div>
            <small>
              {tx('净资产高点 ·')} {last.peak}
            </small>
            <strong>{cash(last.high)}</strong>
          </div>
          <div>
            <small>{tx('相对高点')}</small>
            <strong>{percentText(last.drawdown)}</strong>
          </div>
        </div>
      )}
      {points.length >= 2 ? (
        <HistoryLine
          data={points.map((p) => ({ ...p, value: p[key] }))}
          label={tx(figures[key])}
          ratio={ratio}
        />
      ) : (
        <Empty title={tx('等待第二份月报')} />
      )}
      {points.some((p) => p.changed) && (
        <Note warn>{tx('合并范围变化或无法核对时断开趋势，重新计算高点。')}</Note>
      )}
      {points.some((p) => p.delayed) && <small>{tx('部分月报含延迟报价。')}</small>}
    </Panel>
  )
}

function share(p: Row, dimension: string, name: string) {
  const r = p.shares[dimension]
  // An absent ordinary category in a complete statement is zero. Section membership
  // was not stored by earlier versions and must never be inferred.
  if (!r || +p.assets === 0) return null
  if (!Object.hasOwn(r, name)) return dimension === 'special' ? null : '0'
  return r[name]
}
export function Drift({ points }: { points: Row[] }) {
  const [dimension, choose] = useState('category'),
    [selected, pick] = useState(''),
    [start, from] = useState('')
  const last = points.at(-1)
  const comparable = points.slice(points.reduce((last, p, i) => (p.changed ? i : last), 0))
  const earlier = comparable.slice(0, -1)
  const first = earlier.find((p) => p.id === start) ?? earlier.at(-1)
  const keys = [...new Set(comparable.flatMap((p) => Object.keys(p.shares[dimension] ?? {})))]
  const rows = keys
    .map((id) => {
      const begin = first ? share(first, dimension, id) : null
      const end = last ? share(last, dimension, id) : null
      const display =
        dimension === 'category' || dimension === 'special'
          ? last?.labels[dimension][id] ||
            first?.labels[dimension][id] ||
            comparable.find((r) => r.labels[dimension][id])?.labels[dimension][id] ||
            id
          : id
      return {
        id,
        begin,
        end,
        display:
          dimension === 'special'
            ? portfolioName({ id, name: display })
            : dimension === 'liquidity' ||
                (dimension === 'category' && id === display) ||
                (dimension === 'institution' && id === '未填机构')
              ? tx(display)
              : display,
        delta:
          begin === null || end === null ? null : (Math.round(+end * 100) - Math.round(+begin * 100)) / 100,
      }
    })
    .sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) || Number(b.end) - Number(a.end))
  const active = rows.find((r) => r.id === selected) ?? rows[0]
  return (
    <Panel
      title={tx('配置变化')}
      action={
        <div className="row wrap">
          <Select
            name={tx('配置维度')}
            value={dimension}
            values={systemLabels(dimensions)}
            onChange={(k) => {
              choose(k)
              pick('')
            }}
          />
          {first && (
            <Select
              name={tx('配置对照日')}
              value={first.id}
              values={Object.fromEntries(earlier.map((p) => [p.id, p.on]))}
              onChange={from}
            />
          )}
        </div>
      }
    >
      {!last || !first ? (
        <Empty title={tx('需要两份同范围月报')} />
      ) : !active ? (
        <Empty title={tx('本期没有可比较的资产')} />
      ) : (
        <>
          <div className="analysisTable driftTable">
            <table>
              <thead>
                <tr>
                  <th>{tx(dimensions[dimension as keyof typeof dimensions])}</th>
                  <th className="num">{first.on}</th>
                  <th className="num">{last.on}</th>
                  <th className="num">{tx('变化（百分点）')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    data-active={r.id === active.id}
                    onClick={() => pick(r.id)}
                    className="click"
                  >
                    <td>
                      <button type="button" className="textBtn" aria-pressed={r.id === active.id}>
                        {r.display}
                      </button>
                    </td>
                    <td className="num">{percentText(r.begin)}</td>
                    <td className="num">{percentText(r.end)}</td>
                    <td className={'num ' + tone(r.delta ?? 0)}>
                      {r.delta === null ? '—' : (r.delta > 0 ? '+' : '') + r.delta.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {comparable.length >= 3 && (
            <>
              <div className="pair">
                <b>{active.display}</b>
                <small>{tx('占总资产')}</small>
              </div>
              <HistoryLine
                data={comparable.map((p) => ({ ...p, value: share(p, dimension, active.id) }))}
                label={active.display}
                ratio
              />
            </>
          )}
          {dimension === 'special' && (
            <small>
              {tx(
                '专项按报表保存的分类范围分别计算，可能重叠。Crypto 按代币及相关账户估值，不重复加入交易记录。',
              )}
            </small>
          )}
        </>
      )}
    </Panel>
  )
}

export function Windows({ history }: { history: TimelineData }) {
  const [selected, choose] = useState('')
  const options = {
    ...Object.fromEntries(Object.keys(history.rolling).map((k) => [k, tx('{0} 个月', k)])),
    ...Object.fromEntries(history.years.map((y) => [y.year, tx('{0} 年', y.year)])),
  }
  const key = selected in options ? selected : (Object.keys(history.rolling).at(-1) ?? '')
  const annual = history.years.find((y) => y.year === key)
  const period = annual ?? history.rolling[key]
  return (
    <Panel
      title={tx('滚动与年度复盘')}
      action={
        period ? (
          <Select name={tx('复盘期间')} value={key} values={options} onChange={choose} />
        ) : (
          <Tag>
            {tx('连续')} {history.consecutive} {tx('个月')}
          </Tag>
        )
      }
    >
      {period ? (
        <>
          <div className="row wrap">
            <span>{period.start}</span>
            <ArrowRight size={14} />
            <span>{period.end}</span>
          </div>
          <div className="analysisStats">
            {Object.entries(period.changes).map(([k, n]) => (
              <div key={k}>
                <small>{tx('{0}变化', tx(figures[k as keyof typeof figures]).toLowerCase())}</small>
                <strong className={tone(n)}>{cash(n, true)}</strong>
              </div>
            ))}
            <div>
              <small>{tx('净资产高点')}</small>
              <strong>{cash(period.high)}</strong>
            </div>
            <div>
              <small>{tx('净资产低点')}</small>
              <strong>{cash(period.low)}</strong>
            </div>
            <div>
              <small>{tx('平均自由现金')}</small>
              <strong>{cash(period.averageCash)}</strong>
            </div>
            <div>
              <small>{tx('最低自由现金')}</small>
              <strong>{cash(period.minCash)}</strong>
            </div>
          </div>
          {annual && (
            <div className="pair">
              <span>{tx('全年净资产变化（较上年末）')}</span>
              <b>{annual.fullChange ? cash(annual.fullChange.net, true) : tx('缺少上年末月报')}</b>
            </div>
          )}
          <small>{tx('按首尾两份月报计算变化，未扣除外部资金进出。')}</small>
        </>
      ) : (
        <small>{tx('连续 3、6、12 个月可查看对应区间。完整自然年可查看年度复盘。')}</small>
      )}
    </Panel>
  )
}
export function TargetAllocation() {
  const { state } = useBook()
  const { data, error } = useAnalysis<Health>({ mode: 'health' })
  const [edit, set] = useState<Health>()
  const [detail, show] = useState<string>()
  const row = data?.allocations.find((r) => r.key === detail)
  const name = (id: string) => state.categoryOptions[id]?.name ?? tx('已移除分类')
  return (
    <Panel
      title={tx('目标资产配置')}
      action={
        <FlatAction
          icon={data?.allocations.length ? Pencil : Plus}
          disabled={!data}
          label={tx('设置配置目标')}
          onClick={() => set(data)}
        />
      }
    >
      {!data ? (
        <Loading error={error} />
      ) : !data.allocations.length ? (
        <button type="button" className="link" onClick={() => set(data)}>
          {tx('为当前账本设置目标区间')}
        </button>
      ) : (
        <>
          {data.allocations.map((r) => (
            <button className="allocationTarget" type="button" key={r.key} onClick={() => show(r.key)}>
              <span>
                {name(r.key)}
                <small>
                  {tx('目标')} {percentText(r.target)} · {percentText(r.low)} – {percentText(r.high)}
                </small>
              </span>
              <span className="riskTrack">
                <span style={{ left: r.low + '%', width: +r.high - +r.low + '%' }} />
                <i style={{ left: r.target + '%' }} />
                {r.ratio !== null && <b style={{ left: r.ratio + '%' }} />}
              </span>
              <span className={r.alert ? 'negative' : ''}>
                <b>{percentText(r.ratio)}</b>
                <small>
                  {r.drift === null ? '—' : tx('{0} 个百分点', (+r.drift > 0 ? '+' : '') + r.drift)}
                </small>
              </span>
            </button>
          ))}
          <small>{tx('按当前估值计算。圆点为当前占比，竖线为目标。')}</small>
        </>
      )}
      {edit && <TargetEditor initial={edit} close={() => set(undefined)} />}
      {row && (
        <DetailDialog
          detail={{ title: name(row.key), groups: [['资产明细', row]] }}
          close={() => show(undefined)}
        />
      )}
    </Panel>
  )
}
function TargetEditor({ initial, close }: { initial: Health; close: () => void }) {
  const { state, mutate } = useBook()
  const task = useTask()
  const [base] = useState({ rev: state.rev, scope: state.current.scope })
  const [targets, change] = useState(initial.prefs.targets)
  const choices = Object.fromEntries(
    Object.entries(state.categoryOptions)
      .filter(([k, p]) => !Object.hasOwn(targets, k) && !debts.includes(p.base))
      .map(([k, p]) => [k, p.name]),
  )
  useWindowGuard(targets !== initial.prefs.targets)
  return (
    <Dialog title={tx('设置配置目标')} desc={state.bookNames[base.scope]} close={close}>
      <form
        className="stack compact"
        onSubmit={task.submit(async () => {
          await mutate('risk', { ...base, targets }, tx('已保存配置目标'))
          close()
        })}
      >
        {Object.entries(targets).map(([k, r]) => (
          <div key={k} className="goalBand">
            <div className="row spaced">
              <b>{state.categoryOptions[k]?.name ?? tx('已移除分类')}</b>
              <FlatAction
                icon={X}
                label={tx('移除目标 {0}', state.categoryOptions[k]?.name ?? '')}
                onClick={() => {
                  const copy = { ...targets }
                  delete copy[k]
                  change(copy)
                }}
              />
            </div>
            <div>
              {(['low', 'target', 'high'] as (keyof Target)[]).map((key) => (
                <Field key={key} label={tx({ low: '下限 %', target: '目标 %', high: '上限 %' }[key])}>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    required
                    value={r[key]}
                    onChange={(e) => change({ ...targets, [k]: { ...r, [key]: e.target.value } })}
                  />
                </Field>
              ))}
            </div>
          </div>
        ))}
        {!!Object.keys(choices).length && (
          <Select
            name={tx('选择目标分类')}
            values={{ '': tx('添加目标分类'), ...choices }}
            value=""
            onChange={(k) => {
              if (k) change({ ...targets, [k]: { low: '', target: '', high: '' } })
            }}
          />
        )}
        <small>{tx('按总资产占比填写，目标合计可以低于 100%。')}</small>
        {task.alert}
        <Actions label={tx('保存配置目标')} cancel={close} />
      </form>
    </Dialog>
  )
}
export function TimelineRange({ value, change }: { value: string; change: (s: string) => void }) {
  return <Tabs items={{ 6: '半年', 12: '一年', all: '全部' }} value={value} onChange={change} />
}
export function inRange(points: Row[], today: string, range: string) {
  return points.filter((p) => !+range || monthNumber(today) - monthNumber(p.on) < +range)
}
