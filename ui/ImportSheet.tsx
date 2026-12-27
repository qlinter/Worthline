import { countLabel, notice, tx } from './i18n'
import { cash } from './amounts'
import { useState } from 'react'
import { Download, FileSpreadsheet, ChevronRight } from 'lucide-react'
import {
  useBook,
  usePagination,
  Loading,
  Note,
  Tag,
  Dialog,
  Field,
  FilePicker,
  Select,
  time,
  useTask,
  balance,
} from './shared'
import { categoryKey, optionLabels, purposeFields } from './accountFields'
import { api, download } from './api'
import { useResource } from './useResource'
import type { Summary } from './types'

const decisions = [
  '实际盘点日期',
  '固定倍率及原报价',
  '外币原值与折算',
  '信用卡欠款单位',
  '澳门账户总额与明细',
  'StraitsX 总额与明细',
  '交易所小计去重',
  '应收应付与预算',
  '教育基金归属',
  '球星卡账户总估值',
  '门店权益口径',
  '合并代币估值',
  '券商净值重叠',
  '代币数量与网络',
]
type InputRow = {
  source: string
  book: string
  name: string
  unit: string
  category: string
  categoryKey?: string
  calcRule?: string
  explicitRule?: boolean
  use: string
  useKey?: string
  custody?: string
  value: string
  prior?: string
  network?: string
  on?: string
  institution: string
  hint?: string
  checks?: string
  include: boolean
  match?: string
  share?: string
  revise?: boolean
}
type Formula = {
  sheet: string
  cell: string
  formula: string
  cached: string | null
  calculated: string
  ok: boolean
  control: boolean
}
type Preview = {
  duplicate?: string
  rev: number
  format: string
  id: string
  filename: string
  rows: InputRow[]
  formulas: Formula[]
  quotes: Record<string, string>
  verified: number
  mapped: number
  warnings?: string[]
  trace: {
    sheet: string
    cell: string
    kind: string
    value: string | null
    formula: string
    checks: string
  }[]
}

export function AccountTemplate({ compact = false }: { compact?: boolean }) {
  const { state } = useBook()
  const available = state.checklist.count
  const task = useTask()
  const title = available ? tx('下载当前账户模板') : tx('下载空白模板')
  return (
    <>
      <button
        className={compact ? 'panel dataTile' : 'btn'}
        aria-label={title}
        disabled={task.pending}
        onClick={() => {
          if (
            available &&
            !window.confirm(tx('文件包含全部在用账户的名称和未脱敏余额。请妥善保管，确认下载？'))
          )
            return
          void task.run(() => download('template'))
        }}
      >
        {compact ? (
          <span className="metricIcon accentIcon">
            <FileSpreadsheet />
          </span>
        ) : (
          <Download size={16} />
        )}
        {title}
        {compact && available > 0 && (
          <small>
            {available} {countLabel(available, '个账户')}
          </small>
        )}
        {compact && <ChevronRight />}
      </button>
      {task.alert}
    </>
  )
}

function LegacyInfo({ doc }: { doc: Preview }) {
  return (
    <>
      <div className="threeStats">
        <div>
          <small>{tx('源格映射')}</small>
          <b>{doc.mapped} / 170</b>
        </div>
        <div>
          <small>{tx('公式复核')}</small>
          <b>
            {doc.verified} / {doc.formulas.length}
          </b>
        </div>
        <div>
          <small>{tx('控制合计')}</small>
          <b>{doc.formulas.filter((f) => f.ok && f.control).length} / 4</b>
        </div>
      </div>
      {doc.verified !== doc.formulas.length && (
        <Note warn>{tx('原表缓存或公式未通过核对。请在 Excel 中重算并另存后重试。')}</Note>
      )}
      <details>
        <summary>{tx('四项控制合计与全部公式')}</summary>
        <div className="tableScroll formulaTable">
          <table>
            <thead>
              <tr>
                <th>{tx('源格')}</th>
                <th>{tx('原公式')}</th>
                <th className="num">{tx('缓存')}</th>
                <th className="num">{tx('复算')}</th>
                <th>{tx('核对')}</th>
              </tr>
            </thead>
            <tbody>
              {[...doc.formulas]
                .sort((a, b) => Number(b.control) - Number(a.control))
                .map((f) => (
                  <tr key={f.cell}>
                    <td>{f.cell}</td>
                    <td>{f.formula}</td>
                    <td className="num" data-label={tx('缓存')}>
                      {f.cached || tx('缺失')}
                    </td>
                    <td className="num" data-label={tx('复算')}>
                      {f.calculated}
                    </td>
                    <td>{f.ok ? tx('通过') : tx('待核')}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>{tx('查看源格索引')}</summary>
        <div className="scrollList">
          {doc.trace.map((t) => (
            <div key={t.sheet + t.cell} className="pair">
              <span>
                {t.sheet}!{t.cell} · {tx(t.kind)} {t.checks}
              </span>
              <span>{t.formula || t.value || '—'}</span>
            </div>
          ))}
        </div>
      </details>
    </>
  )
}

function includeMissing(labels: Record<string, string>, key: string, message: string) {
  return Object.hasOwn(labels, key) ? labels : { [key]: message, ...labels }
}

export function ImportDialog() {
  const { state, open, mutate, msg } = useBook(),
    task = useTask()
  const [doc, load] = useState<Preview>(),
    [rows, update] = useState<InputRow[]>([]),
    [on, set] = useState(state.today)
  const [choice, decide] = useState<Record<string, string>>({}),
    [note, explain] = useState(''),
    [prices, enable] = useState(true)
  const legacy = doc?.format === 'legacy'
  const count = rows.filter((r) => r.include).length
  const { items, offset, controls } = usePagination(rows, 50)
  const categories = optionLabels(state.categoryOptions)
  const purposes = optionLabels(state.useOptions)
  const custodies = { '': tx('未填托管方式'), ...optionLabels(state.custodyOptions) }
  function patch(i: number, changes: Partial<InputRow>) {
    update((list) => list.map((r, j) => (offset + i === j ? { ...r, ...changes } : r)))
  }
  async function read(file: File) {
    if (file.size > 5 * 1024 * 1024) throw Error(tx('文件最大为 5 MB'))
    const preview = await api<Preview>('import?filename=' + encodeURIComponent(file.name), file)
    if (preview.duplicate) {
      open({ type: 'batch', id: preview.duplicate })
      return
    }
    set(preview.format === 'legacy' ? '' : state.today)
    load(preview)
    update(preview.rows)
  }
  async function save() {
    if (!doc) return
    const current = doc.format === 'current'
    const choices = Object.fromEntries(
      rows
        .filter((r) => r.include)
        .map((r) => [
          r.source,
          current
            ? {}
            : {
                unit: r.unit,
                category: r.category,
                categoryKey: r.categoryKey || '',
                name: r.name,
                revise: r.revise,
                book: r.book,
                use: r.use,
                useKey: r.useKey || '',
                custody: r.custody || '',
                share: r.share,
              },
        ]),
    )
    const r = await mutate('commit', {
      id: doc.id,
      rev: doc.rev,
      on,
      choices,
      note,
      decisions: choice,
      usePrices: prices,
      confirmBalances: current,
    })
    msg(tx('已导入 {0} 行', r.count))
    open({ type: 'batch', id: r.id! })
  }
  return (
    <Dialog title={doc ? tx('核对导入内容') : tx('导入表格')} large={!!doc}>
      {!doc ? (
        <div className="stack">
          <div className="filePick">
            <FileSpreadsheet size={28} />
            <h3>{tx('选择 Excel 或 CSV 文件')}</h3>
            <p>{tx('Excel 或 UTF-8 CSV · 最大 5 MB')}</p>
            <FilePicker
              hideLabel
              label={tx('导入文件')}
              accept=".xlsx,.csv"
              disabled={task.pending}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) task.run(() => read(f))
                e.target.value = ''
              }}
            />
          </div>

          <AccountTemplate />
          {task.pending && <Loading />}
          {task.alert}
        </div>
      ) : doc.format === 'current' ? (
        <div className="stack compact">
          <p>{rows.length ? tx('{0} · 仅更新勾选项，同日余额将被替换。', state.today) : tx('余额无变化')}</p>
          {!!rows.length && (
            <div className="scrollList" key={offset}>
              {items.map((r, i) => (
                <label className="sheetEdit" key={r.source}>
                  <input
                    type="checkbox"
                    aria-label={tx('更新 {0}', r.name)}
                    checked={r.include}
                    onChange={(e) => patch(i, { include: e.target.checked })}
                  />
                  <span>
                    <b>{r.name}</b>
                    <small>
                      {[
                        state.bookNames[r.book],
                        r.institution,
                        r.network,
                        state.categoryOptions[categoryKey(r)]?.name || r.category,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <span>
                    <small>
                      {tx('原余额')} {balance(state, r.prior, r.unit)} {r.unit}
                    </small>
                    <b className={r.value === '0' ? 'negative' : ''}>
                      {balance(state, r.value, r.unit)} {r.unit}
                      {r.value === '0' ? tx(' · 清零') : ''}
                    </b>
                  </span>
                </label>
              ))}
            </div>
          )}
          {controls}
          {task.alert}
          <div className="actions">
            <button className="btn" disabled={task.pending} onClick={() => open(null)}>
              {rows.length ? tx('取消') : tx('关闭窗口')}
            </button>
            {!!rows.length && (
              <button
                className="btn primary"
                disabled={task.pending || !count}
                onClick={() => task.run(save)}
              >
                {tx('确认更新')} {count} {tx('个余额')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="stack compact">
          <div className="row wrap spaced">
            <b>{doc.filename}</b>
            <span>
              {count} / {rows.length} {tx('行将计入')}
            </span>
          </div>
          {legacy && <LegacyInfo doc={doc} />}
          {doc.warnings?.map((m) => (
            <Note key={m} warn>
              {tx(m)}
            </Note>
          ))}
          <Field
            label={legacy ? tx('实际盘点日（请按账单手动指定）') : tx('默认核对日（文件中已填写的日期优先）')}
          >
            <input type="date" value={on} max={state.today} onChange={(e) => set(e.target.value)} />
          </Field>
          {legacy && (
            <Note warn>{tx('核对外币单位。合计与明细只选一组。重复持仓请取消独立行并填写划拨比例。')}</Note>
          )}
          <div className="row wrap">
            <button className="link" onClick={() => update(rows.map((r) => ({ ...r, include: false })))}>
              {tx('全部取消')}
            </button>
            <button className="link" onClick={() => update(doc.rows)}>
              {tx('还原推荐选择')}
            </button>
            <span className="small muted">{tx('同日余额需确认修订')}</span>
          </div>
          <div className="tableScroll importRows" key={offset}>
            <table>
              <thead>
                <tr>
                  <th>{tx('计入')}</th>
                  <th>{tx('源格 / 行')}</th>
                  <th>{tx('账户')}</th>
                  <th className="num">{tx('原值')}</th>
                  <th>{tx('单位')}</th>
                  <th>{tx('分类')}</th>
                  {state.owners.edu && <th className="num">{state.owners.edu} %</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((r, i) => (
                  <tr key={r.source}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={tx('计入 {0}', notice(r.source))}
                        checked={r.include}
                        onChange={(e) => patch(i, { include: e.target.checked })}
                      />
                    </td>
                    <td>
                      {r.source.split('!')[1]}
                      <small>{state.bookNames[r.book]}</small>
                      <small>{r.checks}</small>
                    </td>
                    <td>
                      <input
                        value={r.name}
                        aria-label={tx('名称 {0}', notice(r.source))}
                        onChange={(e) => patch(i, { name: e.target.value })}
                      />
                      <small>
                        {[
                          r.institution,
                          r.explicitRule && r.calcRule && !r.match
                            ? state.ruleNames.category[r.calcRule]
                            : '',
                          r.hint,
                          r.on,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      {r.include && r.match && (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={!!r.revise}
                            onChange={(e) => patch(i, { revise: e.target.checked })}
                          />
                          {tx('允许修订同日实数')}
                        </label>
                      )}
                    </td>
                    <td className="num" data-label={tx('原值')}>
                      {balance(state, r.value, r.unit)}
                    </td>
                    <td data-label={tx('单位')}>
                      <Select values={state.units} value={r.unit} onChange={(u) => patch(i, { unit: u })} />
                    </td>
                    <td data-label={tx('分类')}>
                      <Select
                        name={tx('分类 {0}', notice(r.source))}
                        values={includeMissing(categories, categoryKey(r), tx('已删除，请重选'))}
                        value={categoryKey(r)}
                        onChange={(id) =>
                          patch(i, {
                            category: state.categoryOptions[id].base,
                            categoryKey: id === state.categoryOptions[id].base ? '' : id,
                          })
                        }
                      />
                      <Select
                        name={tx('资金限制 {0}', notice(r.source))}
                        values={includeMissing(purposes, r.useKey || r.use, tx('资金限制已删除，请重选'))}
                        value={r.useKey || r.use}
                        onChange={(id) => patch(i, purposeFields(r, id, state.useOptions[id].base))}
                      />
                      {(r.custody || !legacy) && (
                        <Select
                          name={tx('托管方式 {0}', notice(r.source))}
                          values={includeMissing(custodies, r.custody || '', tx('托管方式已删除'))}
                          value={r.custody || ''}
                          onChange={(custody) => patch(i, { custody })}
                        />
                      )}
                    </td>
                    {state.owners.edu && (
                      <td data-label={state.owners.edu + ' %'}>
                        {r.book !== 'edu' && (
                          <input
                            aria-label={state.owners.edu + ' ' + r.source}
                            value={r.share || ''}
                            inputMode="decimal"
                            onChange={(e) => patch(i, { share: e.target.value })}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {controls}
          {legacy && (
            <>
              <label className="check">
                <input type="checkbox" checked={prices} onChange={(e) => enable(e.target.checked)} />
                {tx('保留主表报价供该日估值使用，双账共用。已有市场报价优先。')}
              </label>
              <h3>{tx('迁移核对事项')}</h3>
              <div className="decisionList">
                {decisions.map((name, i) => {
                  const key = 'D' + String(i + 1).padStart(2, '0')
                  return (
                    <div key={key} className="pair">
                      <span>
                        {key}　{tx(name)}
                      </span>
                      <Select
                        values={{ '': tx('待确认'), 已核实: tx('已核实'), 不适用: tx('不适用') }}
                        value={choice[key] || ''}
                        onChange={(v) => decide({ ...choice, [key]: v })}
                      />
                    </div>
                  )
                })}
              </div>
              <Field label={tx('处理依据与排除项')}>
                <textarea
                  value={note}
                  onChange={(e) => explain(e.target.value)}
                  placeholder={tx('说明日期、币种、合计、归属和应付处理方式')}
                />
              </Field>
            </>
          )}
          {task.alert}
          <div className="actions">
            <button className="btn" onClick={() => open(null)}>
              {tx('取消')}
            </button>
            <button
              className="btn primary"
              disabled={
                task.pending ||
                !count ||
                !on ||
                (legacy &&
                  (doc.verified !== doc.formulas.length ||
                    !note.trim() ||
                    Object.values(choice).filter(Boolean).length !== decisions.length))
              }
              onClick={() => task.run(save)}
            >
              {tx('确认导入')} {count} {countLabel(count, '行')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}

export function BatchDetail({ id }: { id: string }) {
  const { state, open, mutate } = useBook(),
    task = useTask()
  const { data: doc, error } = useResource<
    Preview & Summary & { note: string; choices: Record<string, unknown>; decisions: Record<string, string> }
  >('batch/' + id)
  const [ask, confirm] = useState(false)
  return (
    <Dialog large title={tx('导入批次')} desc={doc?.filename}>
      {!doc ? (
        error ? (
          <Note warn>{error}</Note>
        ) : (
          <Loading />
        )
      ) : (
        <div className="stack compact">
          <div className="row wrap">
            <Tag kind={doc.undone ? 'warn' : 'ok'}>{doc.undone ? tx('已撤回') : tx('已导入')}</Tag>
            <span>
              {time(doc.at)} {tx('· 共')} {doc.count} {countLabel(doc.count, '项')}
            </span>
          </div>
          {doc.format === 'legacy' && (
            <>
              <LegacyInfo doc={doc} />
              <p>
                {tx('核对依据 ·')} {doc.note}
              </p>
              {Object.entries(doc.comparison || {}).map(([s, c]) => (
                <div className="pair" key={s}>
                  <span>
                    {state.bookNames[s]} {tx('· 旧表')} {cash(c.legacy)}
                  </span>
                  <b>
                    {tx('导入后')} {cash(c.net)} · {c.diff === null ? tx('缺价') : cash(c.diff, true)}
                  </b>
                </div>
              ))}
              <small>{tx('导入后金额含已有账户。')}</small>
            </>
          )}
          <details>
            <summary>{tx('已选择的来源行')}</summary>
            <div className="scrollList">
              {doc.rows
                .filter((r) => doc.choices[r.source])
                .map((r) => (
                  <div className="pair" key={r.source}>
                    <span>
                      {notice(r.source)} · {r.name}
                    </span>
                    <b>
                      {balance(state, r.value, r.unit)} {r.unit}
                    </b>
                  </div>
                ))}
            </div>
          </details>
          {ask && (
            <Note warn>
              {tx('撤回将移除此批次新增的持仓、核对和原报价。已有后续引用的批次请在账户与资产中更正。')}
            </Note>
          )}
          {task.alert}
          <div className="actions">
            {!doc.undone && (
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  ask
                    ? task.run(async () => {
                        await mutate('undo', { id }, tx('已撤回本次导入'))
                        open(null)
                      })
                    : confirm(true)
                }
              >
                {ask ? tx('确认撤回') : tx('撤回批次')}
              </button>
            )}
            <button className="btn primary" onClick={() => open(null)}>
              {tx('完成')}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
