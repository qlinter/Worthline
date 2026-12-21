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
import type { Scope, Line, Entry } from './types'
import { api, errorText } from './api'
import { Metrics, Arrival } from './Overview'

import { AccountTree } from './AccountTree'
import { EducationProgress, StoreReturns, type StoreLine, type Plan } from './Targets'
export { Goals } from './Targets'
import { AccountEvidence } from './Evidence'
import { CardBudget, type CardBudgetSummary } from './CardBudget'
import type { Evidence } from './types'

export function Accounts() {
  const { state, open } = useBook(),
    v = state.current
  const [layout, mode] = useState('list')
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
        [
          p.name,
          p.institution,
          p.unit,
          p.region,
          p.use,
          p.note,
          p.category,
          p.area,
          p.custody,
          p.wallet,
          p.network,
        ]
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
        className="accountList"
        title={'账户明细 · ' + list.length}
        action={
          <div className="row wrap">
            <Tabs items={{ list: '账户列表', tree: '树状视图' }} value={layout} onChange={mode} />
            <button className="link" onClick={() => open({ type: 'import' })}>
              <FileInput size={15} />
              从表格导入
            </button>
          </div>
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
          {layout === 'list' && (
            <Select
              name="排序"
              values={{ value: '金额从高到低', time: '最久未核优先', name: '按账户名称' }}
              value={sort}
              onChange={order}
            />
          )}
        </div>
        {layout === 'tree' ? (
          <AccountTree key={v.scope} list={list} />
        ) : list.length ? (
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
                  <th className="num">操作</th>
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
                      {p.transit ? <b>{p.name}</b> : <button className="textBtn">{p.name}</button>}
                      <small>
                        {[p.institution, p.region, p.use === '自由' ? '' : p.use].filter(Boolean).join(' · ')}
                      </small>
                    </td>
                    <td>
                      <Tag kind={p.sign === -1 ? 'warn' : ''}>{p.category}</Tag>
                      {+p.share > 0 && (
                        <small>
                          {scopes.edu} {p.share}%
                        </small>
                      )}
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
                      ) : p.checked.slice(0, 7) === state.today.slice(0, 7) ? (
                        <Tag kind="ok">本月已核</Tag>
                      ) : (
                        <Tag>本月待核</Tag>
                      )}
                    </td>
                    <td className="num">
                      {!p.transit && (
                        <button
                          className="link"
                          onClick={(e) => {
                            e.stopPropagation()
                            open({ type: 'balance', id: p.id })
                          }}
                        >
                          {p.category === '球星卡' ? '更新总值' : '更新余额'}
                        </button>
                      )}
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
        {layout === 'list' && <Pages n={list.length} index={page} change={setPage} />}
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
      {!!state.legacyEvents.length && <LegacyEvents key={v.scope} />}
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
          {(p.area || p.custody) && (
            <>
              <span>地区及托管</span>
              <b>{[p.region, p.area, p.custody].filter(Boolean).join(' · ')}</b>
            </>
          )}
          {p.wallet && (
            <>
              <span>数字资产账户</span>
              <b>{p.wallet}</b>
            </>
          )}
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
              <span>教育基金占用</span>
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
                <button className="btn" onClick={() => open({ type: 'position', id })}>
                  <Edit3 size={15} />
                  编辑与核对
                </button>
                <button className="btn primary" onClick={() => open({ type: 'balance', id })}>
                  {p.category === '球星卡' ? '更新总值' : '更新余额'}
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
    name: p?.name || (category === '球星卡' ? 'Card Vault' : ''),
    institution: p?.institution || '',
    area: p?.area || '',
    custody: p?.custody || '',
    wallet: p?.wallet || '',
    redeemDays: p?.redeemDays?.toString() || '',
    dividends: p?.dividends || '',
    capitalBack: p?.capitalBack || '',
    dividendOn: p?.dividendOn || '',
    category: p?.category || category || '活期',
    book: p?.book || (category === '证券基金' || (!category && scope === 'edu') ? 'edu' : 'main'),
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
    store = form.category === '门店权益',
    cards = form.category === '球星卡'
  const values = state.categories.filter((c) => !p || debts.includes(c) === debts.includes(p.category))
  const held = scope === 'edu' && form.book === 'main'
  const [expanded, expand] = useState(false)
  const compact = !p && cards && category === '球星卡' && !expanded
  return (
    <Dialog
      title={p ? '编辑与核对' : '添加账户'}
      desc={
        cards
          ? '填入 Card Vault 中该账户的总估值即可，无需逐张登记。已有同一批卡时，请直接更新原账户。'
          : held
            ? '填写账户全额，教育基金按比例分配。'
            : p
              ? '余额留空时只更新资料。'
              : '填入核对日的余额或数量。信用卡、借款、应付均填未偿金额的正数。'
      }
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
              autoFocus={!compact}
              required
              placeholder={cards ? '如 Card Vault' : '如 工资卡、美元定存'}
              maxLength={120}
              value={form.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          {!compact && (
            <Field label="机构或保管位置">
              <input
                value={form.institution}
                placeholder="可填别名"
                onChange={(e) => patch({ institution: e.target.value })}
              />
            </Field>
          )}
          <Field label="所属账本">
            <Select
              value={form.book}
              disabled={!!p}
              values={{ main: scopes.main, edu: scopes.edu }}
              onChange={(book) =>
                patch({
                  book: book as Scope,
                  share: book === 'main' && form.use === scopes.edu ? '100' : '0',
                  pendingOwner: false,
                })
              }
            />
          </Field>
          <Field label="分类">
            <Select
              name="分类"
              values={values}
              value={form.category}
              onChange={(category) =>
                patch({
                  category,
                  ...(!p && !form.name && category === '球星卡' ? { name: 'Card Vault' } : {}),
                  ...(!p && cards && category !== '球星卡' && form.name === 'Card Vault' ? { name: '' } : {}),
                  ...(category === '球星卡' && form.use === '球星卡专款' ? { use: '自由' } : {}),
                  ...(debts.includes(category) ? { share: '0', use: '自由' } : {}),
                  unit: isCoin(form.unit) && category !== '数字资产' ? 'CNY' : form.unit,
                })
              }
            />
          </Field>
          <Field label="单位">
            <Select
              disabled={!!p}
              values={cards ? state.units.filter((u) => !isCoin(u)) : state.units}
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
                  : cards
                    ? '账户总估值'
                    : store
                      ? '本人持有价值'
                      : '原币余额 / 净值'
            }
          >
            <input
              inputMode="decimal"
              autoFocus={compact}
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
              归属待核，可能已计入「个人」（暂不能确认「合并」报表）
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
          {!compact && (
            <Field label="地区">
              <Select
                values={['境内', '境外', '其他']}
                value={form.region}
                onChange={(region) => patch({ region })}
              />
            </Field>
          )}
          {!compact && (
            <>
              <Field label="国家或地区细分">
                <input
                  maxLength={40}
                  value={form.area}
                  onChange={(e) => patch({ area: e.target.value })}
                  placeholder="如 中国香港、新加坡"
                />
              </Field>
              <Field label="托管方式">
                <Select
                  values={{
                    '': '未填',
                    ...Object.fromEntries(
                      [
                        '银行',
                        '券商',
                        '交易所',
                        '自托管钱包',
                        '基金平台',
                        '支付平台',
                        '自行持有',
                        '其他',
                      ].map((k) => [k, k]),
                    ),
                  }}
                  value={form.custody}
                  onChange={(custody) => patch({ custody })}
                />
              </Field>
            </>
          )}
          {!compact && !debt && (
            <Field label="资金用途">
              <Select
                values={uses.slice(0, -1).filter((u) => !cards || u !== '球星卡专款' || u === p?.use)}
                value={form.use}
                onChange={(use) =>
                  patch({ use, share: use === scopes.edu && form.book === 'main' ? '100' : '0' })
                }
              />
            </Field>
          )}
          {!compact && form.book === 'main' && !debt && (
            <Field label="教育基金划拨比例 (%)" hint="引用同一份持仓，合并时不重复计入">
              <input
                inputMode="decimal"
                disabled={[scopes.edu, '球星卡专款'].includes(form.use)}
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
          {form.category === '理财' && (
            <Field label="快速赎回天数" hint="可确认时填 1 至 90，留空不计入可用资金">
              <input
                inputMode="numeric"
                value={form.redeemDays}
                onChange={(e) => patch({ redeemDays: e.target.value })}
              />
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
          {store && (
            <>
              <Field label="累计已收分红">
                <input
                  inputMode="decimal"
                  value={form.dividends}
                  onChange={(e) => patch({ dividends: e.target.value })}
                />
              </Field>
              <Field label="最近分红日期">
                <input
                  type="date"
                  max={state.today}
                  value={form.dividendOn}
                  onChange={(e) => patch({ dividendOn: e.target.value })}
                />
              </Field>
              <Field label="累计已收回本金">
                <input
                  inputMode="decimal"
                  value={form.capitalBack}
                  onChange={(e) => patch({ capitalBack: e.target.value })}
                />
              </Field>
              <small className="wide">
                经营数据按 {form.unit} 填累计总额，更新时直接覆盖。分红和返本仅做分析。
              </small>
            </>
          )}
          {store && (
            <Field label="累计实缴">
              <input
                value={form.cost}
                inputMode="decimal"
                onChange={(e) => patch({ cost: e.target.value })}
              />
            </Field>
          )}
          {store && (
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
              label="数字资产账户标识"
              hint="同一账户填写相同别名，留空按机构与名称识别。选法币填总值，选代币分行填数量，两种方式互斥。"
            >
              <input
                maxLength={60}
                value={form.wallet}
                onChange={(e) => patch({ wallet: e.target.value })}
                placeholder="如 主钱包，仅填别名"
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
          {store && (
            <Field wide label="本次估值依据">
              <input
                value={form.basis}
                onChange={(e) => patch({ basis: e.target.value })}
                placeholder="如 按成本暂估、当季权益估值"
              />
            </Field>
          )}
          {!compact && (
            <Field label="备注" wide>
              <input
                value={form.note}
                onChange={(e) => patch({ note: e.target.value })}
                placeholder="如 账户净值已含现金"
              />
            </Field>
          )}
          {compact && (
            <button type="button" className="link wide" onClick={() => expand(true)}>
              <Plus size={15} /> 更多设置（机构、地区、用途和备注）
            </button>
          )}
        </div>
        {p && form.value !== '' && <Note>请填写核对日的实际余额，系统按日期保留每次记录。</Note>}
        {task.alert}
        <Actions label={p ? '保存修改' : '保存账户'} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

export function BalanceEdit({ id, line }: { id: string; line?: Line }) {
  const { state, open, mutate } = useBook()
  const p = state.positions.find((p) => p.id === id)!
  const current = state.current.lines.find((l) => l.id === id) || line
  const [on, setOn] = useState(state.today)
  const [value, setValue] = useState('')
  const [basis, setBasis] = useState('')
  const task = useTask()
  const cards = p.category === '球星卡'
  const label = cards
    ? '账户总估值'
    : debts.includes(p.category)
      ? '未偿余额'
      : isCoin(p.unit)
        ? '代币数量'
        : '实际余额 / 净值'
  const earlier = current && on < current.checked
  return (
    <Dialog
      title={cards ? '更新总值' : '更新余额'}
      desc={[p.name, scopes[p.book], p.category, p.unit].join(' · ')}
    >
      <form
        onSubmit={task.submit(async () => {
          await mutate(
            'balance',
            { id, on, value, basis },
            earlier ? '已补录历史余额' : cards ? '账户总值已更新' : '账户余额已更新',
          )
          open(null)
        })}
      >
        {current && (
          <div className="pair">
            <span>当前全额 · 核对日 {current.checked}</span>
            <b>
              <UnitAmount value={current.base} unit={p.unit} />
            </b>
          </div>
        )}
        <div className="formGrid">
          <Field label="核对日期">
            <input
              type="date"
              value={on}
              min={p.start}
              max={state.today}
              required
              onChange={(e) => setOn(e.target.value)}
            />
          </Field>
          <Field
            label={label + '（' + p.unit + '）'}
            hint={
              cards
                ? '手动填写 Card Vault 的账户总值'
                : debts.includes(p.category)
                  ? '未偿金额填正数，还清填 0'
                  : '填账户全额，允许 0'
            }
          >
            <input
              autoFocus
              inputMode="decimal"
              required
              placeholder="请输入数字，允许 0"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field label="本次说明（选填）" wide>
            <input
              maxLength={500}
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              placeholder={cards ? '如 Card Vault 月末总值' : '如 月末对账单'}
            />
          </Field>
        </div>
        {+p.share > 0 && <Note>请填写个人账户全额，教育基金自动按 {p.share}% 计算。</Note>}
        {earlier && <Note warn>这次补录早于最近核对日，后续已记录的余额和已确认报表保持不变。</Note>}
        {task.alert}
        <Actions label={cards ? '保存总值' : '保存余额'} disabled={task.pending} />
      </form>
    </Dialog>
  )
}

export function PaymentEdit() {
  const { mutate, open, state } = useBook(),
    task = useTask()
  const [form, set] = useState({ due: state.today, name: '', amount: '', income: false })
  return (
    <Dialog
      title="新增收支计划"
      desc="手动计划仅影响「个人」和「合并」的资金安排。已入账的应收应付无需重复添加。"
    >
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
export function Plans() {
  const { state, open, mutate } = useBook()
  const task = useTask()
  return (
    <Dialog
      large
      title="安排与收支计划"
      desc="手动计划只计入「个人」和「合并」的资金安排，不会自动更改账户余额。"
    >
      <div className="split">
        <Arrival />
        <Panel
          title="个人收支计划"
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
          {task.alert}
        </Panel>
      </div>
    </Dialog>
  )
}

function LegacyEvents() {
  const { state, mutate, scope } = useBook()
  const [action, setAction] = useState<Entry | null>(null),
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
  const legacy = state.legacyEvents.filter((e) => ids.has(e.src) || ids.has(e.dst))
  const pending = legacy.filter((e) => e.pending && !e.void)
  const events = legacy
    .filter((e) => (tab === 'void' ? !!e.void : !e.void && (tab === 'all' || e.pending)))
    .sort((a, b) => b.on.localeCompare(a.on))
  if (!legacy.length) return null
  return (
    <details className="panel legacy" open={pending.length > 0}>
      <summary>
        旧版入账流水 · {legacy.length} 笔{pending.length > 0 && ' · ' + pending.length + ' 笔在途'}
      </summary>
      <p className="small muted">
        这些流水已用于计算旧版余额。请勿重复录入。新建的「重大资产变动」只供复盘。
      </p>
      <Panel
        title="历史流水"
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
                              setAction(e)
                            }}
                          >
                            确认到账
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
        <Dialog title="确认旧版在途到账" close={() => setAction(null)}>
          <form
            onSubmit={task.submit(async () => {
              await mutate('legacy_arrive', { id: action.id, on, included }, '已确认旧版转账到账')
              setAction(null)
              index(0)
            })}
          >
            <p>
              <EventName item={action} positions={state.positions} /> · {qty(action.received)}{' '}
              {action.targetUnit}
            </p>
            <Note warn>
              确认后将移除在途金额，并按到账日计入收款账户。若当日实数已含此款，请勾选下方选项避免重复计算。
            </Note>
            <Field label="实际到账日期">
              <input
                required
                type="date"
                value={on}
                max={state.today}
                min={action.on}
                onChange={(e) => when(e.target.value)}
              />
            </Field>
            <label className="check">
              <input type="checkbox" checked={included} onChange={(e) => include(e.target.checked)} />
              收款账户当日实数已含这笔到账
            </label>
            {task.alert}
            <Actions cancel={() => setAction(null)} label="确认到账" />
          </form>
        </Dialog>
      )}
    </details>
  )
}
type SpecialView = {
  budget: CardBudgetSummary
  education: Line[]
  educationTotal: string | null
  pending: boolean
  plan: Plan
  stores: StoreLine[]
  cards: Line[]
  cardTotal: string | null
  reserved: Line[]
  reservedTotal: string | null
}

export function Special() {
  const { state, open } = useBook()
  const [data, set] = useState<SpecialView>()
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    fail('')
    api<SpecialView>('special')
      .then((v) => {
        if (active) set(v)
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
    }
  }, [state.rev, state.market.revision, state.today])
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    )
  if (!data) return <Loading />
  const { education: edu, educationTotal: education, stores, cards, reserved: fund } = data
  const goal = +state.settings.goal
  const percent = goal > 0 && education !== null ? (Number(education) / goal) * 100 : null
  const list = (lines: Line[], allocation = false) => (
    <div className="entryList">
      {lines.map((p) => (
        <button key={p.id} disabled={p.transit} onClick={() => open({ type: 'detail', id: p.id })}>
          <div className="grow">
            <b>{p.name}</b>
            <small>
              {allocation
                ? p.book === 'edu'
                  ? p.pendingOwner
                    ? '归属待核'
                    : '独立账户'
                  : '个人划拨 ' + p.share + '%'
                : p.category + ' · ' + p.checked}
            </small>
          </div>
          <strong>{p.cny === null ? '缺价' : cash(p.sign < 0 ? '-' + p.cny : p.cny)}</strong>
          {!p.transit && <ChevronRight size={15} />}
        </button>
      ))}
    </div>
  )
  return (
    <div className="stack specialPage">
      {data.pending && <Note warn>教育基金归属待核，合计为试算。</Note>}
      <div className="split specialBalances">
        <Panel
          title={scopes.edu}
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '证券基金' })}>
              新增账户
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>专项现值 · 合并时划拨份额只计一次</small>
            <strong>{education === null ? '待补报价' : cash(education)}</strong>
          </div>
          {percent !== null ? (
            <div className="goalProgress">
              <div className="row wrap spaced">
                <span>
                  目标 {cash(goal, 0)}
                  {data.plan.year && ' · ' + data.plan.year + ' 年'}
                </span>
                <b>{fmt(percent, 1)}%</b>
              </div>
              <div className="progressBar">
                <i style={{ width: Math.max(0, Math.min(100, percent)) + '%' }} />
              </div>
              {data.plan.gap !== null && (
                <div className="row wrap spaced">
                  <span>目标缺口</span>
                  <b>{cash(data.plan.gap)}</b>
                </div>
              )}
            </div>
          ) : !goal ? (
            <small>可从个人账户划拨，或添加独立账户。</small>
          ) : (
            <small>补齐报价后显示目标进度。</small>
          )}
          {percent === null && data.plan.year && <small>预计使用年份 · {data.plan.year}</small>}
          <EducationProgress plan={data.plan} />
          {list(edu, true)}
        </Panel>
        <Panel
          title="球星卡账户"
          action={
            <button className="link" onClick={() => open({ type: 'position', category: '球星卡' })}>
              添加账户
              <Plus size={14} />
            </button>
          }
        >
          <div className="subHero">
            <small>账户总估值 · 按所属账本计入总资产</small>
            <strong>{data.cardTotal === null ? '待补报价' : cash(data.cardTotal)}</strong>
          </div>
          <div className="entryList">
            {cards.map((p) => (
              <div key={p.id} className="cardBalance">
                <button className="grow textBtn" onClick={() => open({ type: 'detail', id: p.id })}>
                  {p.name}
                  <small>
                    {scopes[p.book]} · {p.checked}
                  </small>
                </button>
                <strong>
                  <UnitAmount value={p.base} unit={p.unit} />
                </strong>
                <button className="link" onClick={() => open({ type: 'balance', id: p.id, line: p })}>
                  更新总值
                </button>
              </div>
            ))}
          </div>
          {!!fund.length && (
            <details>
              <summary>
                另列专款 · {data.reservedTotal === null ? '待补报价' : cash(data.reservedTotal)}
              </summary>
              <small>专款已在原账户统计，不计入球星卡估值。</small>
              {list(fund)}
            </details>
          )}
          {!cards.length && <small>只需填写 Card Vault 的账户总估值。</small>}
        </Panel>
      </div>
      <CardBudget data={data.budget} />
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
          <StoreReturns rows={stores} />
        ) : (
          <Empty title="暂无门店" desc="只填本人权益，股东借款另记应收。" />
        )}
      </Panel>
    </div>
  )
}
