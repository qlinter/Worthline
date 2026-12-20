import { useState, useEffect } from 'react'
import { ChevronRight, Plus, Search, Edit3, FileInput } from 'lucide-react'
import {
  useBook,
  Loading,
  Field,
  Dialog,
  Actions,
  Tag,
  Tabs,
  Panel,
  Empty,
  Note,
  Select,
  Pages,
  EventName,
  uses,
  isCoin,
  debts,
  fmt,
  cash,
  qty,
  UnitAmount,
  quoted,
  scopes,
  useTask,
} from './shared'
import type { Scope, Modal, View, Line, Entry } from './types'
import { api, errorText } from './api'
import { Metrics, Arrival } from './Overview'

import { AccountEvidence } from './Evidence'
import type { Evidence } from './types'

export function Accounts() {
  const { state, open } = useBook(),
    v = state.current
  const [query, search] = useState(''),
    [tab, setTab] = useState('all'),
    [cat, filter] = useState(''),
    [unit, currency] = useState(''),
    [sort, order] = useState('value'),
    [page, setPage] = useState(0)
  const list = v.lines
    .filter(
      (p) =>
        (tab === 'all' || (tab === 'asset' ? p.sign === 1 : p.sign < 0)) &&
        (!cat || p.category === cat) &&
        (!unit || p.unit === unit) &&
        [p.name, p.institution, p.unit, p.region, p.use, p.note, p.category]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'value'
        ? Number(b.cny) - Number(a.cny)
        : sort === 'time'
          ? a.checked.localeCompare(b.checked)
          : a.name.localeCompare(b.name, 'zh'),
    )
  useEffect(() => setPage(0), [query, tab, cat, unit, sort, v.scope])
  const closed = state.positions.filter(
    (p) => p.closed && (v.scope === 'family' || v.scope === p.book || (v.scope === 'edu' && +p.share > 0)),
  )
  return (
    <div className="stack">
      <Metrics view={v} />
      <Panel
        title={'持仓明细 · ' + list.length}
        action={
          <button className="link" onClick={() => open({ type: 'import' })}>
            <FileInput size={15} />
            从表格导入
          </button>
        }
      >
        <div className="filters">
          <Tabs items={{ all: '全部', asset: '资产', debt: '负债' }} value={tab} onChange={setTab} />
          <div className="search">
            <Search size={16} />
            <input
              aria-label="查找账户"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="账户、机构、地区"
            />
          </div>
          <Select
            name="分类筛选"
            values={{ '': '全部分类', ...Object.fromEntries(state.categories.map((s) => [s, s])) }}
            value={cat}
            onChange={filter}
          />
          <Select
            name="单位筛选"
            values={{ '': '全部单位', ...Object.fromEntries(state.units.map((s) => [s, s])) }}
            value={unit}
            onChange={currency}
          />
          <Select
            name="排序"
            values={{ value: '金额从高到低', time: '最久未核优先', name: '按账户名称' }}
            value={sort}
            onChange={order}
          />
        </div>
        {list.length ? (
          <div className="tableScroll accountTable">
            <table>
              <thead>
                <tr>
                  <th>账户 / 机构</th>
                  <th>分类</th>
                  <th className="num">原币余额 / 数量</th>
                  <th className="num">折合人民币</th>
                  <th className="date">核对日</th>
                  <th className="status">状态</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.slice(page * 15, page * 15 + 15).map((p) => (
                  <tr
                    className="click"
                    key={p.id}
                    onClick={() => !p.transit && open({ type: 'detail', id: p.id })}
                  >
                    <td>
                      <button className="textBtn">{p.name}</button>
                      <small>
                        {[p.institution, p.region, p.use === '自由' ? '' : p.use].filter(Boolean).join(' · ')}
                      </small>
                    </td>
                    <td>
                      <Tag kind={p.sign === -1 ? 'warn' : ''}>{p.category}</Tag>
                      {+p.share > 0 && <small>教育金 {p.share}%</small>}
                    </td>
                    <td className="num">
                      <UnitAmount value={p.value} unit={p.unit} />
                    </td>
                    <td className={'num ' + (p.sign === -1 ? 'negative' : '')}>
                      <b>{p.cny === null ? '未覆盖' : cash(p.sign * Number(p.cny))}</b>
                    </td>
                    <td className="date">
                      <time>{p.checked}</time>
                    </td>
                    <td className="status">
                      {p.transit ? (
                        <Tag>在途</Tag>
                      ) : p.pendingOwner ? (
                        <Tag kind="warn">归属待核</Tag>
                      ) : p.missing.length ? (
                        <Tag kind="warn">缺价</Tag>
                      ) : p.stale.length ? (
                        <Tag kind="warn">报价延迟</Tag>
                      ) : p.base !== p.actual ? (
                        <Tag>推算</Tag>
                      ) : (
                        <Tag kind="ok">已核对</Tag>
                      )}
                    </td>
                    <td>
                      <ChevronRight size={16} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={v.count ? '没有匹配的记录' : '这里将显示你的账户'}

            action={
              !v.count && (
                <button className="btn" onClick={() => open({ type: 'position' })}>
                  录入第一项
                </button>
              )
            }
          />
        )}
        <Pages n={list.length} index={page} change={setPage} />
        {!!closed.length && (
          <details>
            <summary>已关闭的账户 · {closed.length}</summary>
            {closed.map((p) => (
              <button className="pair textBtn" key={p.id} onClick={() => open({ type: 'detail', id: p.id })}>
                {p.name}
                <span>{p.closed}</span>
              </button>
            ))}
          </details>
        )}
      </Panel>
    </div>
  )
}
type RecordRow = {
  id: string
  value: string
  mode: string
  on: string
  recorded: string
  source: string
  note: string
}
export function AccountDetail({ id }: { id: string }) {
  const { state, open, mutate } = useBook()
  const p = state.positions.find((r) => r.id === id)!
  const line = state.current.lines.find((l) => l.id === id)
  const [files, fetched] = useState<Evidence[]>([])
  const [history, set] = useState<RecordRow[]>(),
    [confirm, ask] = useState(false)
  const task = useTask()
  useEffect(() => {
    let current = true
    api<{ history: RecordRow[]; evidence: Evidence[] }>('position/' + id)
      .then((r) => {
        if (current) {
          set(r.history)
          fetched(r.evidence)
        }
      })
      .catch((e) => task.fail(errorText(e)))
    return () => {
      current = false
    }
  }, [id, state.rev])
  return (
    <Dialog title={p.name} desc={[p.institution, p.region, p.category, p.unit].filter(Boolean).join(' · ')}>
      <div className="stack compact">
        {line && (
          <>
            <div className="valueBox">
              <small>折合人民币</small>
              <h2>{cash(line.cny)}</h2>
              <p>
                {qty(line.value)} {p.unit}
                {line.required.map((s) => ' × ' + (state.current.prices[s]?.price || '缺价')).join('')}
              </p>
            </div>
            {line.required.map((s) => {
              const q = state.current.prices[s]
              return (
                <div className="pair" key={s}>
                  <b>
                    {s}/{isCoin(s) ? 'USD' : 'CNY'}
                  </b>
                  <span>{q ? q.source + ' · ' + quoted(q) : '暂无可信报价'}</span>
                </div>
              )
            })}
            {line.base !== line.value && (
              <Note>
                划拨份额 · 账户全额 {qty(line.base)} {line.unit}
              </Note>
            )}
          </>
        )}
        <div className="kv">
          <span>账本与用途</span>
          <b>
            {scopes[p.book]} · {p.use}
          </b>
          {!!p.network && (
            <>
              <span>网络 / 位置</span>
              <b>{p.network}</b>
            </>
          )}
          {!!p.due && (
            <>
              <span>到期日</span>
              <b>{p.due}</b>
            </>
          )}
          {!!p.source && (
            <>
              <span>原始来源</span>
              <b>{p.source}</b>
            </>
          )}
          {!!p.note && (
            <>
              <span>备注</span>
              <b>{p.note}</b>
            </>
          )}
          {+p.share > 0 && (
            <>
              <span>教育金占用</span>
              <b>{p.share}%</b>
            </>
          )}
        </div>
        <AccountEvidence id={id} items={files} />
        <h3>核对记录</h3>
        {!history ? (
          <Loading />
        ) : (
          <div className="entryList">
            {history.map((o) => (
              <div key={o.id}>
                <div className="grow">
                  <b>{o.on}</b>
                  <small>{[o.mode, o.source, o.note].filter(Boolean).join(' · ')}</small>
                </div>
                <strong>
                  {qty(o.value)} {p.unit}
                </strong>
              </div>
            ))}
          </div>
        )}
        {task.alert}
        {confirm && <Note warn>余额归零后可关闭账户，历史记录保留。</Note>}
        {!p.closed && (
          <div className="actions">
            {confirm ? (
              <>
                <button className="btn" onClick={() => ask(false)}>
                  取消
                </button>
                <button
                  className="btn danger"
                  onClick={() =>
                    task.run(async () => {
                      await mutate('close', { id }, '账户已关闭')
                      open(null)
                    })
                  }
                >
                  确认关闭
                </button>
              </>
            ) : (
              <>
                <button className="link dangerText" onClick={() => ask(true)}>
                  关闭账户
                </button>
                <span className="grow" />
                <button className="btn" onClick={() => open({ type: 'event', kind: '转账', src: id })}>
                  转账
                </button>
                <button className="btn primary" onClick={() => open({ type: 'position', id })}>
                  <Edit3 size={15} />
                  编辑与核对
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
export function EditAccount({ id, category }: { id?: string; category?: string }) {
  const { state, scope, open, mutate, setScope } = useBook()
  const p = state.positions.find((p) => p.id === id)
  const line = state.current.lines.find((l) => l.id === id)
  const task = useTask()
  const [form, set] = useState({
    pendingOwner: p?.pendingOwner || false,
    name: p?.name || '',
    institution: p?.institution || '',
    category: p?.category || category || '活期',
    book: p?.book || (scope === 'edu' || category === '证券基金' ? 'edu' : 'main'),
    region: p?.region || '境内',
    use: p?.use || '自由',
    unit: p?.unit || 'CNY',
    value: '',
    on: state.today,
    due: p?.due || '',
    note: p?.note || '',
    basis: '',
    share: p?.share || '0',
    cost: p?.cost || '',
    equity: p?.equity || '',
    network: p?.network || '',
    renew: p?.renew || false,
    certain: p?.certain || false,
  })
  const patch = (v: Partial<typeof form>) => set((f) => ({ ...f, ...v }))
  const debt = debts.includes(form.category),
    privateAsset = ['门店权益', '球星卡'].includes(form.category)
  const values = state.categories.filter((c) => !p || debts.includes(c) === debts.includes(p.category))
  const held = scope === 'edu' && form.book === 'main'
  return (
    <Dialog
      title={p ? '编辑与核对' : '添加账户'}
      desc={held ? '填写账户全额，教育金按比例分配。' : p ? '余额留空时只更新资料。' : '负债也填正数。'}
    >
      <form
        onSubmit={task.submit(async () => {
          await mutate('position', { ...form, id }, p ? '账户已更新' : '已添加 ' + form.name)
          if (scope !== 'family' && scope !== form.book && !(held && Number(form.share) > 0))
            setScope(form.book as Scope)
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label="账户名称">
            <input
              autoFocus
              required
              placeholder="如 工资卡、美元定存"
              maxLength={120}
              value={form.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label="机构或保管位置">
            <input
              value={form.institution}
              placeholder="可填别名"
              onChange={(e) => patch({ institution: e.target.value })}
            />
          </Field>
          <Field label="所属账本">
            <Select
              value={form.book}
              disabled={!!p}
              values={{ main: '个人主账', edu: '独立教育金' }}
              onChange={(book) => patch({ book: book as Scope, share: '0', pendingOwner: false })}
            />
          </Field>
          <Field label="分类">
            <Select
              values={values}
              value={form.category}
              onChange={(category) =>
                patch({
                  category,
                  ...(debts.includes(category) ? { share: '0', use: '自由' } : {}),
                  unit: isCoin(form.unit) && category !== '数字资产' ? 'CNY' : form.unit,
                })
              }
            />
          </Field>
          <Field label="单位">
            <Select
              disabled={!!p}
              values={state.units}
              value={form.unit}
              onChange={(unit) => patch({ unit, ...(isCoin(unit) ? { category: '数字资产' } : {}) })}
            />
          </Field>
          <Field
            label={
              isCoin(form.unit)
                ? '代币数量'
                : debt
                  ? '未偿余额'
                  : privateAsset
                    ? '本人持有价值'
                    : '原币余额 / 净值'
            }
          >
            <input
              inputMode="decimal"
              required={!p}
              value={form.value}
              placeholder={line ? '上次 ' + line.actual : '请输入数字，允许 0'}
              onChange={(e) => patch({ value: e.target.value })}
            />
          </Field>
          {form.book === 'edu' && (
            <label className="check wide">
              <input
                type="checkbox"
                checked={form.pendingOwner}
                onChange={(e) => patch({ pendingOwner: e.target.checked })}
              />
              归属待核，可能已计入主账（暂停家庭合并确认）
            </label>
          )}
          <Field label="余额核对日">
            <input
              type="date"
              value={form.on}
              min={p?.start}
              max={state.today}
              required
              onChange={(e) => patch({ on: e.target.value })}
            />
          </Field>
          <Field label="地区">
            <Select
              values={['境内', '境外', '其他']}
              value={form.region}
              onChange={(region) => patch({ region })}
            />
          </Field>
          {!debt && (
            <Field label="资金用途">
              <Select
                values={uses.slice(0, -1)}
                value={form.use}
                onChange={(use) =>
                  patch({ use, share: use === '教育金' && form.book === 'main' ? '100' : '0' })
                }
              />
            </Field>
          )}
          {form.book === 'main' && !debt && (
            <Field label="教育金划拨比例 (%)" hint="引用同一份持仓，合并时不重复计入">
              <input
                inputMode="decimal"
                disabled={['教育金', '球星卡专款'].includes(form.use)}
                value={form.share}
                onChange={(e) => patch({ share: e.target.value })}
              />
            </Field>
          )}
          {(debt || ['定存', '应收'].includes(form.category)) && (
            <Field label="到期日">
              <input type="date" value={form.due} onChange={(e) => patch({ due: e.target.value })} />
            </Field>
          )}
          {form.category === '定存' && (
            <label className="check">
              <input
                type="checkbox"
                checked={form.renew}
                onChange={(e) => patch({ renew: e.target.checked })}
              />
              到期续存
            </label>
          )}
          {form.category === '应收' && (
            <label className="check">
              <input
                type="checkbox"
                checked={form.certain}
                onChange={(e) => patch({ certain: e.target.checked })}
              />
              确认会在到期日收回
            </label>
          )}
          {privateAsset && (
            <Field label={form.category === '门店权益' ? '累计实缴' : '持有成本'}>
              <input
                value={form.cost}
                inputMode="decimal"
                onChange={(e) => patch({ cost: e.target.value })}
              />
            </Field>
          )}
          {form.category === '门店权益' && (
            <Field label="持股比例 (%)" hint="仅作记录，不再乘以本人权益">
              <input
                value={form.equity}
                inputMode="decimal"
                onChange={(e) => patch({ equity: e.target.value })}
              />
            </Field>
          )}
          {form.category === '数字资产' && (
            <Field
              wide
              label="网络或托管位置"
              hint={
                ['XUSD', 'XSGD'].includes(form.unit)
                  ? '此代码专指 StraitsX 发行的 ' + form.unit + '。请核实发行方，同名项目应按法币总值记录。'
                  : isCoin(form.unit)
                    ? '只支持行情中心标明的资产。同名代币请核实身份。'
                    : '只有总估值时请选择法币。'
              }
            >
              <input
                value={form.network}
                onChange={(e) => patch({ network: e.target.value })}
                placeholder="如 Ethereum 主网，不要填写私钥或地址"
              />
            </Field>
          )}
          {privateAsset && (
            <Field wide label="本次估值依据">
              <input
                value={form.basis}
                onChange={(e) => patch({ basis: e.target.value })}
                placeholder="如 按成本暂估、当季权益估值"
              />
            </Field>
          )}
          <Field label="备注" wide>
            <input
              value={form.note}
              onChange={(e) => patch({ note: e.target.value })}
              placeholder="如 账户净值已含现金"
            />
          </Field>
        </div>
        {p && form.value !== '' && <Note>实数包含核对日及之前的流水。</Note>}
        {task.alert}
        <Actions label={p ? '保存修改' : '保存账户'} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

export function EventEdit({ preset }: { preset: Extract<Modal, { type: 'event' }> }) {
  const { state, mutate, open } = useBook(),
    task = useTask()
  const [kind, setKind] = useState(preset.kind || '收入')
  const [form, set] = useState({
    src: preset.src || '',
    dst: preset.dst || '',
    on: state.today,
    amount: '',
    received: '',
    fee: '',
    actualCny: '',
    note: '',
    pending: false,
    included: false,
  })
  const choices = state.positions.filter((p) => !p.closed)
  const opts = {
    '': '选择账户',
    ...Object.fromEntries(
      choices.map((p) => [p.id, p.name + ' · ' + p.unit + (p.book === 'edu' ? ' · 教育金' : '')]),
    ),
  }
  const from = !['收入', '分红', '利息'].includes(kind),
    to = !['支出', '费用'].includes(kind)
  const out = choices.find((p) => p.id === form.src),
    into = choices.find((p) => p.id === form.dst)
  const cross = from && to && out && into && out.unit !== into.unit
  const unit = (from ? out : into)?.unit || ''
  const change = (f: Partial<typeof form>) => set((old) => ({ ...old, ...f }))
  if (!choices.length)
    return (
      <Dialog title="记录变动">
        <Empty
          title="先添加一个账户"

          action={
            <button className="btn primary" onClick={() => open({ type: 'position' })}>
              添加账户
            </button>
          }
        />
      </Dialog>
    )
  return (
    <Dialog title="记一笔变动">
      <form
        onSubmit={task.submit(async () => {
          await mutate(
            'event',
            {
              ...form,
              type: kind,
              src: from ? form.src : '',
              dst: to ? form.dst : '',
              fee: from ? form.fee : '',
              pending: kind === '转账' && form.pending,
            },
            '变动已记录',
          )
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label="变动类型">
            <Select
              values={state.types}
              value={kind}
              onChange={(v) => {
                setKind(v)
                change({ src: '', dst: '', pending: false, fee: '', actualCny: '' })
              }}
            />
          </Field>
          <Field label="发生日期">
            <input
              type="date"
              value={form.on}
              max={state.today}
              required
              onChange={(e) => change({ on: e.target.value })}
            />
          </Field>
          {from && (
            <Field wide={!to} label={kind === '借入' ? '借款账户（增加负债）' : '转出账户'}>
              <Select value={form.src} values={opts} onChange={(src) => change({ src })} />
            </Field>
          )}
          {to && (
            <Field wide={!from} label={kind === '还款' ? '还入账户（减少负债）' : '转入账户'}>
              <Select value={form.dst} values={opts} onChange={(dst) => change({ dst })} />
            </Field>
          )}
          <Field label={(cross ? '转出金额 / 数量' : '金额 / 数量') + ' ' + unit}>
            <input
              required
              inputMode="decimal"
              placeholder="不含手续费"
              value={form.amount}
              onChange={(e) => change({ amount: e.target.value })}
            />
          </Field>
          {cross && (
            <Field label={'实际到账 ' + into.unit}>
              <input
                required
                inputMode="decimal"
                value={form.received}
                onChange={(e) => change({ received: e.target.value })}
              />
            </Field>
          )}
          {from && (
            <Field label={'手续费 ' + unit} hint="从转出账户额外扣除">
              <input
                inputMode="decimal"
                placeholder="0"
                value={form.fee}
                onChange={(e) => change({ fee: e.target.value })}
              />
            </Field>
          )}
          {unit && unit !== 'CNY' && (
            <Field label="发生额折合人民币" hint="可留空，优先采用当日可用行情">
              <input
                value={form.actualCny}
                inputMode="decimal"
                onChange={(e) => change({ actualCny: e.target.value })}
              />
            </Field>
          )}
          <Field wide label="备注">
            <input value={form.note} onChange={(e) => change({ note: e.target.value })} />
          </Field>
        </div>
        {kind === '转账' && !cross && (
          <label className="check">
            <input
              type="checkbox"
              checked={form.pending}
              onChange={(e) => change({ pending: e.target.checked })}
            />
            在途，尚未到账
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={form.included}
            onChange={(e) => change({ included: e.target.checked })}
          />
          本笔已包含在同日核对的实数里
        </label>
        <Note>
          {kind === '分红'
            ? '如已确认为应收，请改用「收回」，从应收转入银行，避免重复。'
            : kind === '还款'
              ? '本金填入发生额，利息请另记费用。'
              : '晚于该笔的核对实数优先。已确认的月报不会自动改变。'}
        </Note>
        {task.alert}
        <Actions label="保存变动" disabled={task.pending || (from && !form.src) || (to && !form.dst)} />
      </form>
    </Dialog>
  )
}

export function PaymentEdit() {
  const { mutate, open, state } = useBook(),
    task = useTask()
  const [form, set] = useState({ due: state.today, name: '', amount: '', income: false })
  return (
    <Dialog title="新增收支计划" desc="计划不计入净资产。已入账的应收应付无需重复添加。">
      <form
        onSubmit={task.submit(async () => {
          await mutate('plan', form, '已添加收支计划')
          open(null)
        })}
      >
        <div className="formGrid">
          <Field label="名称" wide>
            <input
              required
              autoFocus
              value={form.name}
              onChange={(e) => set({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="预计日期">
            <input
              required
              type="date"
              value={form.due}
              onChange={(e) => set({ ...form, due: e.target.value })}
            />
          </Field>
          <Field label="金额 CNY">
            <input
              required
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set({ ...form, amount: e.target.value })}
            />
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={form.income}
              onChange={(e) => set({ ...form, income: e.target.checked })}
            />
            确定入账（默认支出）
          </label>
        </div>
        {task.alert}
        <Actions label="添加计划" />
      </form>
    </Dialog>
  )
}
export function ActivityPage() {
  const { state, open, mutate, scope } = useBook()
  const [action, setAction] = useState<{ e: Entry; kind: 'arrive' | 'void' } | null>(null),
    [reason, why] = useState(''),
    [on, when] = useState(state.today),
    [included, include] = useState(false)
  const task = useTask()
  const [tab, set] = useState('all'),
    [page, index] = useState(0)
  const ids = new Set(
    state.positions
      .filter((p) => scope === 'family' || p.book === scope || (scope === 'edu' && +p.share > 0))
      .map((p) => p.id),
  )
  const events = state.events
    .filter(
      (e) =>
        (ids.has(e.src) || ids.has(e.dst)) &&
        (tab === 'void' ? !!e.void : !e.void && (tab === 'all' || e.pending)),
    )
    .sort((a, b) => b.on.localeCompare(a.on))
  return (
    <div className="stack">
      <div className="split">
        <Arrival />
        <Panel
          title="收支计划"
          action={
            <button className="link" onClick={() => open({ type: 'payment' })}>
              <Plus size={15} />
              添加计划
            </button>
          }
        >
          {state.plans.length ? (
            <div className="entryList">
              {state.plans.map((p) => (
                <div key={p.id}>
                  <div className="grow">
                    <b>{p.name}</b>
                    <small>{p.due}</small>
                  </div>
                  <strong>{cash(+p.amount * (p.income ? 1 : -1), 2, true)}</strong>
                  <button
                    className="link"
                    onClick={() =>
                      task.run(() =>
                        mutate(
                          'plan',
                          { id: p.id, done: !p.done },
                          p.done ? '已重新加入安排' : '已从未来安排移除',
                        ),
                      )
                    }
                  >
                    {p.done ? '重新安排' : '标为完成'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="没有手动计划" desc="信用卡、借款和定存自动列入资金安排。" />
          )}
          {!action && task.alert}
        </Panel>
      </div>
      <Panel
        title="重要变动"
        action={
          <Tabs
            items={{ all: '全部', pending: '在途', void: '已作废' }}
            value={tab}
            onChange={(v) => {
              set(v)
              index(0)
            }}
          />
        }
      >
        {events.length ? (
          <div className="tableScroll activityTable">
            <table>
              <thead>
                <tr>
                  <th className="date">日期</th>
                  <th>变动</th>
                  <th>账户</th>
                  <th className="num">发生额</th>
                  <th>说明</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {events.slice(page * 15, page * 15 + 15).map((e) => (
                  <tr key={e.id}>
                    <td className="date">
                      <time>{e.on}</time>
                    </td>
                    <td>
                      <Tag>{e.type}</Tag>
                      {e.pending && <Tag kind="warn">在途</Tag>}
                    </td>
                    <td>
                      <EventName item={e} positions={state.positions} />
                      {e.arrived && <small>{e.arrived} 到账</small>}
                    </td>
                    <td className="num">
                      <b>
                        <UnitAmount value={e.amount} unit={e.unit} />
                      </b>
                      {e.unit !== e.targetUnit && (
                        <small>
                          到账 <UnitAmount value={e.received} unit={e.targetUnit} />
                        </small>
                      )}
                      {+e.fee > 0 && <small>手续费 {qty(e.fee)}</small>}
                    </td>
                    <td>
                      {e.note || '—'}
                      {e.included && <small>含于同日核对</small>}
                      {e.void && <small>作废 · {e.reason}</small>}
                    </td>
                    <td>
                      <div className="row">
                        {e.pending && !e.void && (
                          <button
                            className="link"
                            onClick={() => {
                              include(false)
                              when(state.today)
                              setAction({ e, kind: 'arrive' })
                            }}
                          >
                            确认到账
                          </button>
                        )}
                        {!e.void && (
                          <button
                            className="link dim"
                            onClick={() => {
                              why('')
                              setAction({ e, kind: 'void' })
                            }}
                          >
                            作废
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="暂无变动记录" />
        )}
        <Pages n={events.length} index={page} change={index} />
      </Panel>
      {action && (
        <Dialog title={action.kind === 'void' ? '作废这笔变动？' : '确认到账'} close={() => setAction(null)}>
          <form
            onSubmit={task.submit(async () => {
              await mutate(
                'event_update',
                { id: action.e.id, action: action.kind, reason, on, included },
                '已更新',
              )
              setAction(null)
            })}
          >
            <p>
              {action.e.type} · {qty(action.e.amount)} {action.e.unit}
            </p>
            {action.kind === 'void' ? (
              <Field label="作废原因" hint="保留原记录，不更改已确认报表。">
                <input required value={reason} onChange={(e) => why(e.target.value)} />
              </Field>
            ) : (
              <Field label="实际到账日期">
                <input
                  required
                  type="date"
                  value={on}
                  max={state.today}
                  min={action.e.on}
                  onChange={(e) => when(e.target.value)}
                />
              </Field>
            )}
            {action.kind === 'arrive' && (
              <label className="check">
                <input type="checkbox" checked={included} onChange={(e) => include(e.target.checked)} />
                收款账户当日实数已含这笔到账
              </label>
            )}
            {task.alert}
            <Actions
              cancel={() => setAction(null)}
              label={action.kind === 'void' ? '确认作废' : '确认到账'}
            />
          </form>
        </Dialog>
      )}
    </div>
  )
}
export function Goals() {
  const { state, mutate, open } = useBook(),
    task = useTask()
  const [goal, g] = useState(state.settings.goal),
    [budget, b] = useState(state.settings.budget)
  return (
    <Dialog title="目标与额度" desc="单位为人民币，留空取消设置。">
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          await mutate('settings', { goal, budget }, '目标已保存')
          open(null)
        })}
      >
        <Field label="教育金目标">
          <input value={goal} inputMode="decimal" onChange={(e) => g(e.target.value)} />
        </Field>
        <Field label="本年球星卡购买预算" hint="仅统计已记录的买入，不含存量收藏。">
          <input inputMode="decimal" value={budget} onChange={(e) => b(e.target.value)} />
        </Field>
        {task.alert}
        <Actions label="保存设置" />
      </form>
    </Dialog>
  )
}
export function Special() {
  const { state, open, scope } = useBook()
  const [family, set] = useState<View>(),
    task = useTask()
  useEffect(() => {
    if (scope === 'family') {
      set(state.current)
      return
    }
    void task.run(async () => set((await api<{ current: View }>('state?scope=family')).current))
  }, [state.rev, state.market.revision, scope])
  if (!family) return task.alert || <Loading />
  const edu = family.lines.filter((p) => p.book === 'edu' || +p.share > 0)
  const stores = family.lines.filter((p) => p.category === '门店权益')
  const cards = family.lines.filter((p) => p.category === '球星卡')
  const fund = family.lines.filter((p) => p.use === '球星卡专款')
  const sum = (lines: Line[], allocated = false) =>
    lines.reduce(
      (n, p) => n + Number(p.cny) * p.sign * (allocated && p.book !== 'edu' ? +p.share / 100 : 1),
      0,
    )
  const education = sum(edu, true),
    goal = +state.settings.goal
  const buys = state.events.filter(
    (e) =>
      !e.void &&
      e.type === '买入' &&
      e.on.slice(0, 4) === state.today.slice(0, 4) &&
      state.positions.some((p) => p.id === e.dst && p.category === '球星卡'),
  )
  const used = buys.reduce((n, e) => n + Number(e.cny), 0)
  const list = (lines: Line[], allocation = false) => (
    <div className="entryList">
      {lines.map((p) => (
        <button key={p.id} onClick={() => open({ type: 'detail', id: p.id })}>
          <div className="grow">
            <b>{p.name}</b>
            <small>
              {allocation
                ? p.book === 'edu'
                  ? p.pendingOwner
                    ? '归属待核'
                    : '独立账户'
                  : '主账划拨 ' + p.share + '%'
                : p.category + ' · ' + p.checked}
            </small>
          </div>
          <strong>{p.cny === null ? '缺价' : cash(sum([p], allocation))}</strong>
          <ChevronRight size={15} />
        </button>
      ))}
    </div>
  )
  return (
    <div className="stack">
      {(!!family.missing.length || !!family.pendingOwners.length) && (
        <Note warn>
          {family.missing.length ? '仅统计有报价的持仓。' : ''}
          {family.pendingOwners.length ? '教育金归属待核，合计为试算。' : ''}
        </Note>
      )}
      <div className="split">
        <Panel
          title="教育金"
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '证券基金' })}>
              新增账户
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>专项现值</small>
            <strong>{cash(education)}</strong>
          </div>
          {goal > 0 ? (
            <>
              <div className="progressBar">
                <i style={{ width: Math.max(0, Math.min(100, (education / goal) * 100)) + '%' }} />
              </div>
              <div className="pair small">
                <span>目标 {cash(goal, 0)}</span>
                <b>{fmt((education / goal) * 100, 1)}%</b>
              </div>
            </>
          ) : (
            <p className="muted">可从主账按比例划入，或单独建账。</p>
          )}
          {list(edu, true)}
        </Panel>
        <Panel
          title="球星卡"
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '球星卡' })}>
              新增藏品
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>收藏资产</small>
            <strong>{cash(sum(cards))}</strong>
          </div>
          <div className="pair">
            <span>购买专款</span>
            <b>{cash(sum(fund))}</b>
          </div>
          <div className="pair">
            <span>本年已记录买入</span>
            <b>
              {cash(used)}
              {buys.some((e) => !e.cny) ? '（部分）' : ''}
            </b>
          </div>
          <div className="pair">
            <span>剩余预算</span>
            <b>{state.settings.budget ? cash(+state.settings.budget - used) : '未设置'}</b>
          </div>
          {list([...cards, ...fund])}
        </Panel>
      </div>
      <Panel
        title="门店权益"
        action={
          <button className="link" onClick={() => open({ type: 'position', category: '门店权益' })}>
            新增门店
            <Plus size={14} />
          </button>
        }
      >
        {stores.length ? (
          <div className="tableScroll storeTable">
            <table>
              <thead>
                <tr>
                  <th>门店</th>
                  <th className="num">持股比例</th>
                  <th className="num">累计实缴</th>
                  <th className="num">本人权益估值</th>
                  <th className="date">核对日</th>
                  <th>依据</th>
                </tr>
              </thead>
              <tbody>
                {stores.map((p) => (
                  <tr key={p.id} className="click" onClick={() => open({ type: 'detail', id: p.id })}>
                    <td>
                      <button className="textBtn">{p.name}</button>
                    </td>
                    <td className="num">{+p.equity ? p.equity + '%' : '—'}</td>
                    <td className="num">
                      <UnitAmount value={p.cost} unit={p.unit} />
                    </td>
                    <td className="num">
                      <b>{cash(p.cny)}</b>
                    </td>
                    <td className="date">
                      <time>{p.checked}</time>
                    </td>
                    <td>{p.basis || p.note || '待补'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="分别记录每家门店的权益" desc="按本人权益估值，股东借款另记应收。" />
        )}
      </Panel>
    </div>
  )
}
