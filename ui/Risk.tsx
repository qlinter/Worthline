import { countLabel, tx } from './i18n'
import { systemLabels } from './displayLabels'
import { useState } from 'react'
import { ChevronRight, SlidersHorizontal, ArrowLeftRight } from 'lucide-react'
import { cash, percentText } from './amounts'
import {
  dayLabels,
  dims,
  label,
  useAnalysis,
  type AmountParts,
  type Health,
  type CrossTable,
} from './analysis'
import {
  Actions,
  Dialog,
  Empty,
  Loading,
  Note,
  Panel,
  Select,
  Tag,
  useBook,
  usePagination,
  useTask,
  useWindowGuard,
} from './shared'
import { FlatAction } from './FlatAction'
import { PageLayout, Module } from './PageLayout'

const names: Record<string, string> = {
  leverage: '资产负债率',
  cashRatio: '自由现金率',
  coverage: '现金负债覆盖率',
  shortCoverage: '短期偿债覆盖率',
  restricted: '受限资产占比',
  illiquid: '非流动资产占比',
  account: '最大单一账户',
  topAccounts: '前三大账户',
  institution: '最大单一机构',
  topInstitutions: '前三大机构',
  category: '最大资产类别',
  currency: '最大计价单位',
  token: '最大单一代币',
}
const basis: Record<string, string[]> = {
  leverage: ['总负债', '总资产'],
  cashRatio: ['自由现金', '总资产'],
  coverage: ['自由现金', '总负债'],
  shortCoverage: ['期限内可用资金', '同期到期负债'],
  restricted: ['不可自由安排的资产', '总资产'],
  illiquid: ['非流动资产', '总资产'],
}
const routes: Record<string, string> = {
  now: '即时资金',
  mature: '确定到期',
  redeem: '主动赎回',
  restricted: '受限及专项预留',
  later: '一年后可用',
  uncertain: '期限或回款待核',
  sale: '需出售或赎回',
  illiquid: '非流动资产',
  missing: '待补报价',
}
type Detail = { title: string; groups: [string, AmountParts][]; ratio?: string | null; note?: string }

function PartList({ part, title }: { part: AmountParts; title: string }) {
  const { state, open } = useBook()
  const lines = state.current.lines.filter((p) => Object.hasOwn(part.parts, p.id))
  const { items, controls } = usePagination(lines, 8)
  const incomplete = Object.values(part.parts).includes(null)
  return (
    <section className="analysisParts">
      <div className="pair">
        <b>{title}</b>
        <b>{incomplete ? '—' : cash(part.amount)}</b>
      </div>
      {items.map((p) => (
        <button
          type="button"
          className="analysisLine"
          key={p.id}
          disabled={p.transit}
          onClick={() => open({ type: 'detail', id: p.id })}
        >
          <span>
            {p.name}
            <small>
              {state.bookNames[p.book]} · {p.unit}
            </small>
          </span>
          <b>{cash(part.parts[p.id])}</b>
          <ChevronRight size={15} />
        </button>
      ))}
      {controls}
    </section>
  )
}
export function DetailDialog({ detail, close }: { detail: Detail; close: () => void }) {
  const { state } = useBook()
  return (
    <Dialog title={detail.title} close={close}>
      {detail.ratio !== undefined && (
        <div className="equation">
          <b>{percentText(detail.ratio)}</b>
          <span>{detail.groups.map(([name]) => tx(name)).join(' ÷ ')}</span>
        </div>
      )}
      {detail.note && <Note>{detail.note}</Note>}
      {!!state.current.missing.length && <Note warn>{tx('存在缺价，仅列出已知金额。')}</Note>}
      {detail.groups.map(([name, parts], i) => (
        <PartList key={i} title={tx(name)} part={parts} />
      ))}
    </Dialog>
  )
}

function Thresholds({ data, close }: { data: Health; close: () => void }) {
  const { state, mutate } = useBook()
  const [start] = useState({ scope: state.current.scope, rev: state.rev })
  const [limits, set] = useState(data.prefs.limits)
  const task = useTask()
  useWindowGuard(limits !== data.prefs.limits)
  return (
    <Dialog title={tx('关注阈值')} desc={state.bookNames[start.scope]} close={close}>
      <form
        onSubmit={task.submit(async () => {
          await mutate('risk', { ...start, limits }, tx('已保存关注阈值'))
          close()
        })}
      >
        <small>{tx('按百分比填写。留空关闭该项提醒。')}</small>
        {[...data.metrics, ...data.concentration].map((m) => (
          <label key={m.key} className="limitRow">
            <span>{tx(names[m.key])}</span>
            <small>{m.direction === 'min' ? tx('低于') : tx('高于')}</small>
            <input
              type="number"
              step="any"
              min={0}
              max={['coverage', 'shortCoverage'].includes(m.key) ? 100000 : 100}
              value={limits[m.key] ?? ''}
              placeholder="—"
              onChange={(e) => set({ ...limits, [m.key]: e.target.value })}
            />
            <span>%</span>
          </label>
        ))}
        {task.alert}
        <Actions label={tx('保存阈值')} cancel={close} />
      </form>
    </Dialog>
  )
}

type HealthProps = { data?: Health; error?: string } & (
  { risk: true } | { risk?: false; days: number; setDays: (n: number) => void }
)

export function HealthPanel(props: HealthProps) {
  const { data, risk, error } = props
  const [editing, edit] = useState(false)
  const alerts = risk ? data?.concentration.filter((r) => r.alert).length : 0
  return (
    <Panel
      className={risk ? '' : 'healthPanel'}
      title={risk ? tx('资产集中度') : tx('资产负债指标')}
      action={
        <div className="row ratioTools">
          {!!alerts && (
            <Tag kind="warn">
              {alerts} {countLabel(alerts, '项提醒')}
            </Tag>
          )}
          <FlatAction
            icon={SlidersHorizontal}
            label={tx('关注阈值')}
            disabled={!data}
            onClick={() => edit(true)}
          />
          {!props.risk && (
            <Select
              name={tx('短期偿债期限')}
              value={String(props.days)}
              values={dayLabels()}
              onChange={(v) => props.setDays(+v)}
            />
          )}
        </div>
      }
    >
      {data ? <Ratios data={data} risk={risk} /> : <Loading error={error} />}
      {editing && data && <Thresholds data={data} close={() => edit(false)} />}
    </Panel>
  )
}

function Ratios({ data, risk = false }: { data: Health; risk?: boolean }) {
  const { state } = useBook()
  const [detail, show] = useState<Detail>()
  const rows = risk ? data.concentration : data.metrics
  return (
    <>
      <div className={risk ? 'riskRanks' : 'riskTiles'}>
        {rows.map((r) => {
          const key = r.key
          const group = basis[key] ?? [names[key], '总资产']
          const highlights = r.labels.map((s) => label(state, key, s)).join(tx('、'))
          const note =
            key === 'shortCoverage'
              ? tx('{0} 天内，含可主动赎回的资金。', data.days) +
                (data.undated.length ? tx('未填到期日的负债未计入。') : '')
              : key === 'restricted'
                ? tx('含划拨、受限、在途及专项预留资金。')
                : key === 'token'
                  ? tx('只计按代币数量记录的账户。')
                  : ''
          return (
            <button
              type="button"
              key={key}
              className={'riskMetric' + (r.alert ? ' flagged' : '')}
              onClick={() =>
                show({
                  title: tx(names[key]),
                  ratio: r.ratio,
                  groups: [
                    [group[0], r.numerator],
                    [group[1], r.denominator],
                  ],
                  note,
                })
              }
            >
              <span>
                {tx(names[key])}
                <ChevronRight size={14} />
              </span>
              {risk && <span className="rankNames">{highlights || '—'}</span>}
              {risk && (
                <span className="riskTrack">
                  <span style={{ width: (r.ratio || 0) + '%' }} />
                </span>
              )}
              <strong>{percentText(r.ratio)}</strong>
              {r.limit !== null && (
                <small>
                  {r.direction === 'max' ? tx('上限') : tx('下限')} {percentText(r.limit)}
                </small>
              )}
            </button>
          )
        })}
      </div>
      {detail && <DetailDialog detail={detail} close={() => show(undefined)} />}
    </>
  )
}

function Matrix() {
  const { state } = useBook()
  const [row, rows] = useState('category'),
    [column, columns] = useState('region')
  const [detail, show] = useState<Detail>()
  const { data, error } = useAnalysis<CrossTable>({ mode: 'matrix', row, column })
  const cells = new Map(data?.cells.map((c) => [JSON.stringify([c.x, c.y]), c]))
  const { items, controls, setPage } = usePagination(data?.rows || [], 12)
  const caption = (dim: string, key: string) => label(state, dim, key)
  function cell(parts: AmountParts | undefined, title: string) {
    if (!parts) return <span className="muted">—</span>
    const incomplete = Object.values(parts.parts).includes(null)
    return (
      <button type="button" onClick={() => show({ title, groups: [['资产明细', parts]] })} aria-label={title}>
        {incomplete ? tx('缺价') : cash(parts.amount)}
      </button>
    )
  }
  function change(a: string, b: string) {
    rows(a)
    columns(b)
    setPage(0)
  }
  return (
    <Panel
      title={tx('交叉分析')}
      action={
        <div className="row crossControls">
          <Select
            name={tx('行维度')}
            values={systemLabels(dims)}
            value={row}
            onChange={(v) => change(v, v === column ? row : column)}
          />
          <FlatAction icon={ArrowLeftRight} label={tx('交换行列')} onClick={() => change(column, row)} />
          <Select
            name={tx('列维度')}
            values={systemLabels(dims)}
            value={column}
            onChange={(v) => change(v === row ? column : row, v)}
          />
        </div>
      }
    >
      {!data ? (
        <Loading error={error} />
      ) : !data.rows.length ? (
        <Empty title={tx('暂无资产')} />
      ) : (
        <div className="analysisTable crossTable">
          <table>
            <thead>
              <tr>
                <th>{tx(dims[row as keyof typeof dims])}</th>
                {data.columns.map((c) => (
                  <th key={c.key}>{caption(column, c.key)}</th>
                ))}
                <th>{tx('合计')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.key}>
                  <th>{caption(row, r.key)}</th>
                  {data.columns.map((c) => (
                    <td key={c.key}>
                      {cell(
                        cells.get(JSON.stringify([r.key, c.key])),
                        caption(row, r.key) + ' · ' + caption(column, c.key),
                      )}
                    </td>
                  ))}
                  <td>{cell(r, caption(row, r.key))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{tx('合计')}</th>
                {data.columns.map((c) => (
                  <td key={c.key}>{cell(c, caption(column, c.key))}</td>
                ))}
                <td>
                  {cash(
                    state.current.lines.some((p) => p.sign > 0 && p.cny === null)
                      ? null
                      : state.current.assets,
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {controls}
      {detail && <DetailDialog detail={detail} close={() => show(undefined)} />}
    </Panel>
  )
}

function LiquidityPanel({ data }: { data: Health }) {
  const { state } = useBook()
  const [detail, show] = useState<Detail>()
  return (
    <Panel title={tx('资金可用时间')} action={<Tag>{tx('累计可用')}</Tag>}>
      {data.categories.missing && <Note warn>{tx('存在缺价，仅列出已知金额。')}</Note>}
      <div className="horizonChart">
        {data.windows.map((r) => {
          const when = r.days ? tx('{0} 天', r.days) : tx('即时')
          return (
            <button
              type="button"
              key={r.days}
              onClick={() =>
                show({
                  title: when + ' · ' + cash(r.amount),
                  groups: [
                    ['即时资金', r.now],
                    ['确定到期', r.mature],
                    ['主动赎回', r.redeem],
                  ],
                })
              }
            >
              <span>{when}</span>
              <span className="riskTrack">
                {[r.now, r.mature, r.redeem].map((a, i) => (
                  <span
                    key={i}
                    style={{
                      width: (+state.current.assets ? (100 * +a.amount) / +state.current.assets : 0) + '%',
                    }}
                  />
                ))}
              </span>
              <b>{cash(r.amount)}</b>
            </button>
          )
        })}
      </div>
      <div className="fundingRoutes">
        {Object.entries(data.categories).map(([k, part]) => (
          <button
            type="button"
            key={k}
            onClick={() => show({ title: tx(routes[k]), groups: [['账户明细', part]] })}
          >
            <span data-route={k}>{tx(routes[k])}</span>
            <b>{k === 'missing' ? '—' : cash(part.amount)}</b>
          </button>
        ))}
      </div>
      {detail && <DetailDialog detail={detail} close={() => show(undefined)} />}
    </Panel>
  )
}
function Exposure({ data }: { data: Health }) {
  const [detail, show] = useState<Detail>()
  return (
    <Panel title={tx('已知外币净敞口')} action={<Tag>{tx('折合 CNY')}</Tag>}>
      {!data.exposure.length && <Empty title={tx('暂无外币账户')} />}
      {data.exposure.map((p) => (
        <button
          type="button"
          key={p.code}
          className="analysisLine"
          onClick={() => show({ title: p.code, groups: [['资产减负债', p]] })}
        >
          <span>{p.code}</span>
          <b>{Object.values(p.parts).includes(null) ? '—' : cash(p.amount)}</b>
          <ChevronRight size={15} />
        </button>
      ))}
      {detail && <DetailDialog detail={detail} close={() => show(undefined)} />}
    </Panel>
  )
}
export function RiskPage({ data, error }: { data?: Health; error?: string }) {
  if (!data) return <Loading error={error} />
  return (
    <PageLayout page="insights.risk">
      <Module id="concentration" label={tx('资产集中度')}>
        <HealthPanel risk data={data} />
      </Module>
      <Module id="matrix" label={tx('交叉分析')}>
        <Matrix />
      </Module>
      <Module id="horizons" label={tx('资金可用时间')}>
        <LiquidityPanel data={data} />
      </Module>
      <Module id="exposure" label={tx('已知外币净敞口')}>
        <Exposure data={data} />
      </Module>
    </PageLayout>
  )
}
