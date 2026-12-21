import { useState, useEffect } from 'react'
import { Download, FileSpreadsheet, ChevronRight } from 'lucide-react'
import { BackupReminder } from './BackupReminder'
import {
  useBook,
  Panel,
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
import { api, errorText, download } from './api'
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

export function DataCenter() {
  const { open, state, msg, reload } = useBook(),
    task = useTask()
  return (
    <div className="stack dataPage">
      {!state.demo && <BackupReminder />}
      <div className="dataCards">
        <section className="panel dataTile">
          <span className="metricIcon mint">
            <FileSpreadsheet size={20} />
          </span>
          <h3>导入模板</h3>
          <div className="row wrap">
            <button
              className="link"
              disabled={task.pending}
              onClick={() => task.run(() => download('blueprint'))}
            >
              下载原科目模板
            </button>
            <button
              className="link"
              disabled={task.pending}
              onClick={() => task.run(() => download('template'))}
            >
              下载精简模板
            </button>
          </div>
        </section>
        <section className="panel dataTile">
          <span className="metricIcon mint">
            <Download size={20} />
          </span>
          <h3>导出数据</h3>
          <div className="row wrap">
            <button className="link" onClick={() => open({ type: 'export' })}>
              导出当前估值
            </button>
            <small>Excel 或 CSV · 默认脱敏</small>
          </div>
        </section>
      </div>
      {task.alert}
      <Panel title="本地账库" action={<Tag kind="ok">{state.demo ? '内存演示' : '已解锁 · 本机加密'}</Tag>}>
        <div className="row wrap spaced localBackup">
          {state.demo ? (
            <small>退出后清空演示数据</small>
          ) : (
            <>
              <div className="grow">
                <small>最近本机备份</small>
                <b>{state.backups[0] || '尚无备份'}</b>
              </div>
              <button
                className="btn"
                disabled={task.pending}
                onClick={() =>
                  task.run(async () => {
                    await api('backup', { local: true })
                    await reload()
                    msg('本机备份已创建')
                  })
                }
              >
                立即本机备份
              </button>
            </>
          )}
        </div>
        <details>
          <summary>账库存储与锁定</summary>
          <div className="kv wideKv">
            <span>存储位置</span>
            <b>{state.demo ? '不保存到磁盘' : state.folder}</b>
            <span>应用版本</span>
            <b>Worthline v{state.version}</b>
            <span>空闲锁定</span>
            <b>15 分钟</b>
          </div>
        </details>
        {!state.demo && (
          <details>
            <summary>最近的备份文件 · {state.backups.length}</summary>
            <div className="scrollList">
              {state.backups.map((name) => (
                <div className="pair" key={name}>
                  <span>{name}</span>
                  <button className="link" onClick={() => task.run(() => download('backup', { name }))}>
                    另存
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
      </Panel>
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
  const task = useTask(),
    { open, msg, reload } = useBook()
  const [independent, set] = useState(true),
    [password, p] = useState(''),
    [confirm, c] = useState('')
  return (
    <Dialog
      title="导出加密备份"
      desc="含账户、球星卡预算与消费、历史版本、行情、重大资产变动、旧版流水、凭证和导入记录。"
    >
      <form
        className="stack compact"
        onSubmit={task.submit(async () => {
          if (independent && (password.length < 8 || password !== confirm))
            throw Error('口令至少 8 位，且两次需一致')
          await download('backup', { password: independent ? password : '' })
          open(null)
          msg('已生成加密备份，请确认下载完成后验证该文件')
          await reload()
        })}
      >
        <label className="check">
          <input type="checkbox" checked={independent} onChange={(e) => set(e.target.checked)} />
          为此副本使用独立口令
        </label>
        {independent ? (
          <>
            <Field label="独立备份口令">
              <input
                required
                minLength={8}
                maxLength={256}
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => p(e.target.value)}
              />
            </Field>
            <Field label="再次输入">
              <input
                required
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => c(e.target.value)}
              />
            </Field>
          </>
        ) : (
          <Note>此副本使用当前解锁口令。</Note>
        )}
        {task.alert}
        <Actions label="导出 .wlb" disabled={task.pending} />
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
    <Dialog
      title="验证或恢复备份"
      desc="仅验证会核对文件并更新匹配的提醒，不会替换账库或更改财务数据。"
      close={close}
    >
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
                  ? '已验证本账库最新的独立备份。'
                  : result.matched === 'earlier'
                    ? '已验证本账库较早的独立备份，最新副本的验证状态保持不变。'
                    : '文件可读，但未匹配本账库的独立导出记录，提醒时间未更新。'}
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
                <Note warn>
                  恢复将替换当前账库，并采用备份口令作为新的解锁口令。若已有账库，替换前会先在本机备份。
                </Note>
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
              继续恢复账库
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

export function ExportDialog({ id }: { id?: string }) {
  const { scope, open, msg } = useBook(),
    task = useTask()
  const [format, set] = useState('xlsx'),
    [full, show] = useState(false)
  return (
    <Dialog
      title={id ? '导出确认版本' : '导出当前估值'}
      desc={
        id
          ? 'Excel 仅含确认时的数据，CSV 仅含持仓。'
          : 'Excel 单列所选账本的有效重大资产变动和已有旧版流水。CSV 仅含持仓。'
      }
    >
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          await download('export', { format, full, scope, snapshot: id })
          open(null)
          msg('文件已生成')
        })}
      >
        <Tabs items={{ xlsx: 'Excel 工作簿', csv: 'CSV 持仓表' }} value={format} onChange={set} />
        <label className="check">
          <input type="checkbox" checked={full} onChange={(e) => show(e.target.checked)} />
          导出完整金额、账户名称和备注
        </label>
        {full ? (
          <Note warn>导出文件为明文，请保存在安全的位置。</Note>
        ) : (
          <Note>默认隐藏账户、机构名称、金额、数量及备注，保留类别和日期。</Note>
        )}
        {task.alert}
        <Actions label={full ? '确认完整导出' : '脱敏导出'} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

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
    const choices = Object.fromEntries(
      rows
        .filter((r) => r.include)
        .map((r) => [
          r.source,
          {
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
    })
    msg('已导入 ' + r.count + ' 行')
    open({ type: 'batch', id: r.id! })
  }
  return (
    <Dialog title={doc ? '核对导入内容' : '导入表格'} large={!!doc} desc="本机预览，确认后写入。">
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
          <Note>余额留空跳过，填 0 会保留。</Note>
          <button className="btn primary" onClick={() => task.run(() => download('blueprint'))}>
            <Download size={16} />
            原科目空白模板 · 98 项
          </button>
          <button className="btn" onClick={() => task.run(() => download('template'))}>
            <Download size={16} />
            下载精简版 Excel 模板
          </button>
          {task.pending && <Loading />}
          {task.alert}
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
            <span className="small muted">勾选已有账户时请确认是否修订同日实数。</span>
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
  const [doc, set] = useState<
    Preview & Summary & { note: string; choices: Record<string, unknown>; decisions: Record<string, string> }
  >()
  const [ask, confirm] = useState(false)
  useEffect(() => {
    api<typeof doc>('batch/' + id)
      .then(set)
      .catch((e) => task.fail(errorText(e)))
  }, [id])
  return (
    <Dialog large title="导入批次" desc={doc?.filename}>
      {!doc ? (
        task.alert || <Loading />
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
              <small>导入后的金额包含当日已有账户。差额须结合排除项、汇率和归属核对。</small>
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
            <Note warn>撤回将移除此批次新增的持仓、核对和原报价。已有后续引用的批次请通过盘点修订。</Note>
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
