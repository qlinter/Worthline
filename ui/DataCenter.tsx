import { useState } from 'react'
import { Download, FileSpreadsheet, ChevronRight } from 'lucide-react'
import { BackupReminder } from './BackupReminder'
import { StoragePanel } from './StoragePanel'
import {
  useBook,
  Loading,
  Note,
  Tag,
  Actions,
  Dialog,
  Field,
  Select,
  Tabs,
  time,
  cash,
  qty,
  uses,
  scopes,
  useTask,
} from './shared'
import { api, download } from './api'
import { useResource } from './useResource'
import type { Auth, Summary, Report } from './types'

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
  '球星卡账户总估值与专款',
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
  use: string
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

function AccountTemplate({ compact = false }: { compact?: boolean }) {
  const { state } = useBook()
  const available = state.checklist.count
  const task = useTask()
  const title = available ? '下载当前账户模板' : '下载空白模板'
  return (
    <>
      <button
        className={compact ? 'panel dataTile' : 'btn'}
        aria-label={title}
        disabled={task.pending}
        onClick={() => {
          if (available && !window.confirm('文件包含全部在用账户的名称和未脱敏余额。请妥善保管，确认下载？'))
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
        {compact && available > 0 && <small>{available} 个账户</small>}
        {compact && <ChevronRight />}
      </button>
      {task.alert}
    </>
  )
}

export function DataCenter() {
  const { open, state } = useBook()
  return (
    <div className="stack dataPage">
      <div className="dataCards">
        <AccountTemplate compact />
        <button className="panel dataTile" aria-label="导出当前估值" onClick={() => open({ type: 'export' })}>
          <span className="metricIcon accentIcon">
            <Download />
          </span>
          导出当前估值
          <small>Excel / CSV</small>
          <ChevronRight />
        </button>
      </div>
      {!state.demo && <BackupReminder />}
      <StoragePanel />
      <details className="panel importLog">
        <summary>导入记录 · {state.imports.length}</summary>
        {state.imports.length ? (
          <div className="entryList">
            {state.imports.map((r) => (
              <button key={r.id} onClick={() => open({ type: 'batch', id: r.id })}>
                <div className="grow">
                  <b>{r.filename}</b>
                  <small>
                    {time(r.at)} · {r.count} 行
                  </small>
                </div>
                <Tag kind={r.undone ? '' : 'ok'}>{r.undone ? '已撤回' : '已导入'}</Tag>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        ) : (
          <p className="emptySmall">暂无导入记录</p>
        )}
      </details>
      <details className="panel auditLog">
        <summary>最近操作 · {state.audit.length}</summary>
        <div className="scrollList">
          {state.audit.length ? (
            state.audit.map((a) => (
              <div key={a.id} className="pair">
                <span>{a.action}</span>
                <span className="muted">
                  {time(a.time)} · #{a.rev}
                </span>
              </div>
            ))
          ) : (
            <p className="emptySmall">暂无修改记录</p>
          )}
        </div>
      </details>
    </div>
  )
}

export function Backup() {
  const { open, msg, reload, state } = useBook()
  const task = useTask()
  const location = state.storage?.backup ?? ''
  const [folder, setFolder] = useState(location)
  const [custom, setCustom] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  function close() {
    if (!task.pending) open(null)
  }
  async function save() {
    if (custom && (password.trim() !== password || password.length < 8))
      throw Error('口令至少 8 个字符，首尾不能有空格')
    if (custom && password !== confirm) throw Error('两次输入的口令不一致')
    const data = { password: custom ? password : '' }
    if (folder) await api('backup', { ...data, toFolder: folder })
    else await download('backup', data)
    open(null)
    msg(folder ? '备份已保存到备份文件夹' : '已生成加密备份，请确认下载完成')
    await reload()
  }
  return (
    <Dialog title="创建备份" close={close}>
      <form className="stack compact backupForm" onSubmit={task.submit(save)}>
        <fieldset disabled={task.pending}>
          <legend>保存位置</legend>
          <Tabs
            items={{ folder: '备份文件夹', download: '浏览器下载' }}
            value={folder ? 'folder' : 'download'}
            onChange={(v) => {
              setFolder(v === 'folder' ? location : '')
              task.fail('')
            }}
          />
          <small className="storagePath">{folder || '下载加密文件，可自行保存到云盘。'}</small>
        </fieldset>
        <fieldset disabled={task.pending}>
          <legend>备份口令</legend>
          <Tabs
            items={{ same: '沿用账本口令', custom: '单独设置口令' }}
            value={custom ? 'custom' : 'same'}
            onChange={(v) => {
              setCustom(v === 'custom')
              if (v === 'same') {
                setPassword('')
                setConfirm('')
              }
              task.fail('')
            }}
          />
          {custom && (
            <div className="formGrid" onChange={() => task.fail('')}>
              <Field label="新备份口令">
                <input
                  required
                  minLength={8}
                  maxLength={256}
                  type="password"
                  placeholder="至少 8 个字符"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Field label="再次输入">
                <input
                  required
                  maxLength={256}
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </Field>
            </div>
          )}
        </fieldset>
        {task.alert}
        <Actions label={folder ? '保存 .wlb' : '下载 .wlb'} disabled={task.pending} cancel={close} />
      </form>
    </Dialog>
  )
}

export function Restore({
  close,
  onAuth,
  onVerified,
}: {
  close: () => void
  onAuth: (a: Auth) => Promise<void>
  onVerified?: () => Promise<void>
}) {
  const [file, f] = useState<File>(),
    [password, p] = useState(''),
    [confirm, c] = useState('')
  const [restoring, beginRestore] = useState(false)
  const [result, set] = useState<{
    counts: Record<string, number>
    reports: Report[]
    matched?: 'latest' | 'earlier' | 'untracked'
  }>()
  const task = useTask()
  function reset() {
    set(undefined)
    beginRestore(false)
    c('')
    task.fail('')
  }
  return (
    <Dialog title="验证或恢复备份" desc="仅验证不会替换主数据。" close={close}>
      <form
        className="stack compact"
        onSubmit={task.submit(async () => {
          if (!file) throw Error('请选择备份文件')
          if (result && !restoring) return
          if (result && confirm !== '恢复') throw Error('请输入「恢复」')
          const payload = new Blob([
            JSON.stringify({ password, confirm: result ? confirm : '' }) + '\n',
            file,
          ])
          if (!result) {
            set(await api('restore', payload))
            await onVerified?.()
          } else {
            const r = await api<Auth>('restore', payload)
            close()
            await onAuth(r)
          }
        })}
      >
        <Field label="加密备份文件">
          <input
            type="file"
            required
            accept=".wlb,.wlv"
            disabled={task.pending}
            onChange={(e) => {
              f(e.target.files?.[0])
              reset()
            }}
          />
        </Field>
        <Field label="备份口令">
          <input
            required
            disabled={task.pending}
            type="password"
            value={password}
            autoComplete="off"
            onChange={(e) => {
              p(e.target.value)
              reset()
            }}
          />
        </Field>
        {result && (
          <>
            <Note>
              校验通过，含 {result.counts.position || 0} 个账户，{result.counts.change || 0} 笔重大资产变动，
              {result.counts.card_budget || 0} 个月的球星卡预算与消费，
              {!!result.counts.event && `${result.counts.event} 笔旧版流水，`}
              {result.counts.snapshot || 0} 份报表，{result.counts.evidence || 0} 份附件。
            </Note>
            {result.matched && (
              <p className="small">
                {result.matched === 'latest'
                  ? '最新手动备份已验证。'
                  : result.matched === 'earlier'
                    ? '已验证较早的副本，最新备份状态不变。'
                    : '文件可用，未匹配到当前账本的手动备份记录。'}
              </p>
            )}
            {result.reports.map((r) => (
              <div className="pair" key={r.id}>
                <span>
                  {r.on} · {scopes[r.scope]} v{r.version}
                </span>
                <b>{cash(r.net)}</b>
              </div>
            ))}
            {restoring && (
              <>
                <Note warn>恢复会替换主数据，解锁口令将改为备份口令。已有数据会先在本机备份。</Note>
                <Field label="输入「恢复」继续">
                  <input value={confirm} onChange={(e) => c(e.target.value)} autoComplete="off" />
                </Field>
              </>
            )}
          </>
        )}
        {task.alert}
        {result && !restoring ? (
          <div className="actions">
            <button type="button" className="link" onClick={() => beginRestore(true)}>
              继续恢复主数据
            </button>
            <button type="button" className="btn primary" onClick={close}>
              完成验证
            </button>
          </div>
        ) : (
          <Actions
            label={result ? '确认恢复' : '仅验证文件'}
            cancel={close}
            disabled={task.pending || (!!result && confirm !== '恢复')}
          />
        )}
      </form>
    </Dialog>
  )
}

export { ExportDialog } from './ExportDialog'

function LegacyInfo({ doc }: { doc: Preview }) {
  return (
    <>
      <div className="threeStats">
        <div>
          <small>源格映射</small>
          <b>{doc.mapped} / 170</b>
        </div>
        <div>
          <small>公式复核</small>
          <b>
            {doc.verified} / {doc.formulas.length}
          </b>
        </div>
        <div>
          <small>控制合计</small>
          <b>{doc.formulas.filter((f) => f.ok && f.control).length} / 4</b>
        </div>
      </div>
      {doc.verified !== doc.formulas.length && (
        <Note warn>原表缓存或公式未通过核对。请在 Excel 中重算并另存后重试。</Note>
      )}
      <details>
        <summary>四项控制合计与全部公式</summary>
        <div className="tableScroll formulaTable">
          <table>
            <thead>
              <tr>
                <th>源格</th>
                <th>原公式</th>
                <th className="num">缓存</th>
                <th className="num">复算</th>
                <th>核对</th>
              </tr>
            </thead>
            <tbody>
              {[...doc.formulas]
                .sort((a, b) => Number(b.control) - Number(a.control))
                .map((f) => (
                  <tr key={f.cell}>
                    <td>{f.cell}</td>
                    <td>{f.formula}</td>
                    <td className="num">{f.cached || '缺失'}</td>
                    <td className="num">{f.calculated}</td>
                    <td>{f.ok ? '通过' : '待核'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>查看源格索引</summary>
        <div className="scrollList">
          {doc.trace.map((t) => (
            <div key={t.sheet + t.cell} className="pair">
              <span>
                {t.sheet}!{t.cell} · {t.kind} {t.checks}
              </span>
              <span>{t.formula || t.value || '—'}</span>
            </div>
          ))}
        </div>
      </details>
    </>
  )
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
  function patch(i: number, changes: Partial<InputRow>) {
    update((list) => list.map((r, j) => (i === j ? { ...r, ...changes } : r)))
  }
  async function read(file: File) {
    if (file.size > 5 * 1024 * 1024) throw Error('文件最大为 5 MB')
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
                name: r.name,
                revise: r.revise,
                book: r.book,
                use: r.use,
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
    msg('已导入 ' + r.count + ' 行')
    open({ type: 'batch', id: r.id! })
  }
  return (
    <Dialog title={doc ? '核对导入内容' : '导入表格'} large={!!doc}>
      {!doc ? (
        <div className="stack">
          <div className="filePick">
            <FileSpreadsheet size={28} />
            <h3>选择 Excel 或 CSV 文件</h3>
            <p>Excel 或 UTF-8 CSV · 最大 5 MB</p>
            <input
              type="file"
              aria-label="导入文件"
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
          <p>{rows.length ? state.today + ' · 仅更新勾选项，同日余额将被替换。' : '余额无变化'}</p>
          {!!rows.length && (
            <div className="scrollList">
              {rows.map((r, i) => (
                <label className="sheetEdit" key={r.source}>
                  <input
                    type="checkbox"
                    aria-label={'更新 ' + r.name}
                    checked={r.include}
                    onChange={(e) => patch(i, { include: e.target.checked })}
                  />
                  <span>
                    <b>{r.name}</b>
                    <small>
                      {[scopes[r.book as 'main' | 'edu'], r.institution, r.network, r.category]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <span>
                    <small>
                      原余额 {qty(r.prior)} {r.unit}
                    </small>
                    <b className={r.value === '0' ? 'negative' : ''}>
                      {qty(r.value)} {r.unit}
                      {r.value === '0' ? ' · 清零' : ''}
                    </b>
                  </span>
                </label>
              ))}
            </div>
          )}
          {task.alert}
          <div className="actions">
            <button className="btn" disabled={task.pending} onClick={() => open(null)}>
              {rows.length ? '取消' : '关闭窗口'}
            </button>
            {!!rows.length && (
              <button
                className="btn primary"
                disabled={task.pending || !count}
                onClick={() => task.run(save)}
              >
                确认更新 {count} 个余额
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="stack compact">
          <div className="row wrap spaced">
            <b>{doc.filename}</b>
            <span>
              {count} / {rows.length} 行将计入
            </span>
          </div>
          {legacy && <LegacyInfo doc={doc} />}
          {doc.warnings?.map((m) => (
            <Note key={m} warn>
              {m}
            </Note>
          ))}
          <Field label={legacy ? '实际盘点日（请按账单手动指定）' : '默认核对日（文件中已填写的日期优先）'}>
            <input type="date" value={on} max={state.today} onChange={(e) => set(e.target.value)} />
          </Field>
          {legacy && (
            <Note warn>
              核对外币单位。合计与明细只选一组。若教育基金已计入「个人」，取消独立行并填写划拨比例。
            </Note>
          )}
          <div className="row wrap">
            <button className="link" onClick={() => update(rows.map((r) => ({ ...r, include: false })))}>
              全部取消
            </button>
            <button className="link" onClick={() => update(doc.rows)}>
              还原推荐选择
            </button>
            <span className="small muted">同日余额需确认修订</span>
          </div>
          <div className="tableScroll importRows">
            <table>
              <thead>
                <tr>
                  <th>计入</th>
                  <th>源格 / 行</th>
                  <th>账户</th>
                  <th className="num">原值</th>
                  <th>单位</th>
                  <th>分类</th>
                  <th className="num">教育基金 %</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.source}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={'计入 ' + r.source}
                        checked={r.include}
                        onChange={(e) => patch(i, { include: e.target.checked })}
                      />
                    </td>
                    <td>
                      {r.source.split('!')[1]}
                      <small>{scopes[r.book as 'main' | 'edu']}</small>
                      <small>{r.checks}</small>
                    </td>
                    <td>
                      <input
                        value={r.name}
                        aria-label={'名称 ' + r.source}
                        onChange={(e) => patch(i, { name: e.target.value })}
                      />
                      <small>{[r.institution, r.hint, r.on].filter(Boolean).join(' · ')}</small>
                      {r.include && r.match && (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={!!r.revise}
                            onChange={(e) => patch(i, { revise: e.target.checked })}
                          />
                          允许修订同日实数
                        </label>
                      )}
                    </td>
                    <td className="num">{qty(r.value)}</td>
                    <td>
                      <Select values={state.units} value={r.unit} onChange={(u) => patch(i, { unit: u })} />
                    </td>
                    <td>
                      <Select
                        values={state.categories}
                        value={r.category}
                        onChange={(category) => patch(i, { category })}
                      />
                      {legacy && (
                        <Select
                          name={'用途 ' + r.source}
                          values={uses.slice(0, -1)}
                          value={r.use}
                          onChange={(use) => patch(i, { use })}
                        />
                      )}
                    </td>
                    <td>
                      {r.book === 'main' && (
                        <input
                          aria-label={scopes.edu + ' ' + r.source}
                          value={r.share || ''}
                          inputMode="decimal"
                          onChange={(e) => patch(i, { share: e.target.value })}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {legacy && (
            <>
              <label className="check">
                <input type="checkbox" checked={prices} onChange={(e) => enable(e.target.checked)} />
                保留主表报价供该日估值使用，双账共用。已有市场报价优先。
              </label>
              <h3>迁移核对事项</h3>
              <div className="decisionList">
                {decisions.map((name, i) => {
                  const key = 'D' + String(i + 1).padStart(2, '0')
                  return (
                    <div key={key} className="pair">
                      <span>
                        {key}　{name}
                      </span>
                      <Select
                        values={{ '': '待确认', 已核实: '已核实', 不适用: '不适用' }}
                        value={choice[key] || ''}
                        onChange={(v) => decide({ ...choice, [key]: v })}
                      />
                    </div>
                  )
                })}
              </div>
              <Field label="处理依据与排除项">
                <textarea
                  value={note}
                  onChange={(e) => explain(e.target.value)}
                  placeholder="说明日期、币种、合计、归属和应付处理方式"
                />
              </Field>
            </>
          )}
          {task.alert}
          <div className="actions">
            <button className="btn" onClick={() => open(null)}>
              取消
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
                    Object.values(choice).filter(Boolean).length !== 14))
              }
              onClick={() => task.run(save)}
            >
              确认导入 {count} 行
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}

export function BatchDetail({ id }: { id: string }) {
  const { open, mutate } = useBook(),
    task = useTask()
  const { data: doc, error } = useResource<
    Preview & Summary & { note: string; choices: Record<string, unknown>; decisions: Record<string, string> }
  >('batch/' + id)
  const [ask, confirm] = useState(false)
  return (
    <Dialog large title="导入批次" desc={doc?.filename}>
      {!doc ? (
        error ? (
          <Note warn>{error}</Note>
        ) : (
          <Loading />
        )
      ) : (
        <div className="stack compact">
          <div className="row wrap">
            <Tag kind={doc.undone ? 'warn' : 'ok'}>{doc.undone ? '已撤回' : '已导入'}</Tag>
            <span>
              {time(doc.at)} · 共 {doc.count} 项
            </span>
          </div>
          {doc.format === 'legacy' && (
            <>
              <LegacyInfo doc={doc} />
              <p>核对依据 · {doc.note}</p>
              {Object.entries(doc.comparison || {}).map(([s, c]) => (
                <div className="pair" key={s}>
                  <span>
                    {scopes[s as 'main' | 'edu']} · 旧表 {cash(c.legacy)}
                  </span>
                  <b>
                    导入后 {cash(c.net)} · {c.diff === null ? '缺价' : cash(c.diff, 2, true)}
                  </b>
                </div>
              ))}
              <small>导入后金额含已有账户。</small>
            </>
          )}
          <details>
            <summary>已选择的来源行</summary>
            <div className="scrollList">
              {doc.rows
                .filter((r) => doc.choices[r.source])
                .map((r) => (
                  <div className="pair" key={r.source}>
                    <span>
                      {r.source} · {r.name}
                    </span>
                    <b>
                      {qty(r.value)} {r.unit}
                    </b>
                  </div>
                ))}
            </div>
          </details>
          {ask && (
            <Note warn>撤回将移除此批次新增的持仓、核对和原报价。已有后续引用的批次请在月度对账中更正。</Note>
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
                        await mutate('undo', { id }, '已撤回本次导入')
                        open(null)
                      })
                    : confirm(true)
                }
              >
                {ask ? '确认撤回' : '撤回批次'}
              </button>
            )}
            <button className="btn primary" onClick={() => open(null)}>
              完成
            </button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
