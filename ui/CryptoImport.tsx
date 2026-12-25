import { qty, money, sumValues } from './amounts'
import { useRef, useState } from 'react'
import { FileSpreadsheet, Columns3 } from 'lucide-react'
import { api, ApiError } from './api'
import {
  Actions,
  Dialog,
  Field,
  Note,
  Select,
  useBook,
  usePagination,
  useTask,
  useWindowGuard,
} from './shared'
import { type Base, type JournalRow, currencies } from './crypto'

import type { Section } from './specials'
import { CryptoMapping, type Layout } from './CryptoMapping'

type Row = JournalRow & {
  key: string
  mixed?: string[]
  duplicate?: boolean
  sameDay?: boolean
  error?: string
  cny?: string
  usd?: string
}
type Preview = {
  section: string
  mapping: Layout[]
  pending: boolean
  id: string
  rev: number
  owner: string
  rows: Row[]
}
type Choice = { include: boolean; order: string; sell: string; sold: string; bought: string }
const pageSize = 10

// Show the exact remainder without converting a token amount to a JS float.
function remainder(total: string, part: string) {
  const pattern = /^(?:\d+\.?\d*|\.\d+)$/
  if (!pattern.test(part) || part.length > 64 || !pattern.test(total)) return ''
  if (!/[1-9]/.test(part)) return ''
  const left = sumValues([total, '-' + part])
  if (left.startsWith('-') || !/[1-9]/.test(left)) return ''
  return left.includes('.') ? left.replace(/0+$/, '').replace(/\.$/, '') : left
}

function incomplete(row: Row, choice: Choice) {
  if (!choice.include) return false
  if (!/^[1-9]\d{0,5}$/.test(choice.order)) return true
  if (!row.mixed) return false
  return (
    !choice.sell ||
    (choice.sell === 'split' && !(remainder(row.sold, choice.sold) && remainder(row.bought, choice.bought)))
  )
}

function Split({ row, choice, patch }: { row: Row; choice: Choice; patch: (c: Partial<Choice>) => void }) {
  const [first, second] = row.mixed!
  const sell = remainder(row.sold, choice.sold),
    buy = remainder(row.bought, choice.bought)
  return (
    <div className="cryptoSplit">
      <Field label={first + ' 卖出数量'}>
        <input
          maxLength={64}
          inputMode="decimal"
          value={choice.sold}
          placeholder={row.sold + ' 以内'}
          onChange={(e) => patch({ sold: e.target.value })}
        />
      </Field>
      <Field label={first + ' 对应买入 ' + row.buy}>
        <input
          maxLength={64}
          inputMode="decimal"
          value={choice.bought}
          placeholder={row.bought + ' 以内'}
          onChange={(e) => patch({ bought: e.target.value })}
        />
      </Field>
      <small>
        {sell && buy
          ? qty(sell) + ' ' + second + ' → ' + qty(buy) + ' ' + row.buy
          : '两项都应大于零且小于原数量，余量计入 ' + second + '。'}
      </small>
    </div>
  )
}

export function CryptoImport({
  section,
  base,
  close,
  done,
}: {
  section: Section
  base: Base
  close: () => void
  done: () => void
}) {
  const { scope, state, mutate, msg } = useBook()
  const owners =
    scope === 'family'
      ? Object.fromEntries(state.members.map((id) => [id, state.owners[id]]))
      : { [scope]: state.owners[scope] }
  const [owner, pick] = useState(Object.keys(owners)[0])
  const [preview, show] = useState<Preview>()
  const [mapping, configure] = useState<Layout[]>()
  const [choices, change] = useState<Record<string, Choice>>({})
  const [filter, select] = useState('')
  const task = useTask()
  const fileInput = useRef<HTMLInputElement>(null)
  // Keep a row mounted while the user finishes typing both sides of a split.
  const [reviewKeys, review] = useState(new Set<string>())
  const rows = preview?.rows || []
  const selected = rows.filter((r) => choices[r.key].include)
  const count = selected.length + selected.filter((r) => choices[r.key].sell === 'split').length
  const pending = rows.filter((r) => incomplete(r, choices[r.key]))
  const invalid = rows.filter((r) => r.error).length
  const errors = rows.filter((r) => r.error || r.duplicate || r.mixed)
  const same = rows.filter((r) => r.sameDay)
  const shown =
    filter === 'review'
      ? errors
      : filter === 'same'
        ? same
        : filter === 'pending'
          ? rows.filter((r) => reviewKeys.has(r.key))
          : filter === 'selected'
            ? selected
            : rows
  const { items, controls, setPage } = usePagination(shown, pageSize)
  const stale = !!preview && state.rev !== preview.rev
  useWindowGuard(!!preview && !!count)
  function setFilter(next: string) {
    select(next)
    setPage(0)
    if (next === 'pending') review(new Set(pending.map((r) => r.key)))
  }
  function reset() {
    show(undefined)
    configure(undefined)
    change({})
    select('')
    setPage(0)
    task.fail('')
  }
  function patch(key: string, next: Partial<Choice>) {
    task.fail('')
    change((old) => ({ ...old, [key]: { ...old[key], ...next } }))
  }
  async function load(file: File) {
    reset()
    if (!/\.(xlsx|csv|tsv)$/i.test(file.name) || file.size > 5 * 1024 * 1024)
      throw Error('请选择 5 MB 以内的 .xlsx、UTF-8 CSV 或 TSV 文件')
    const fmt = /\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv'
    const query = new URLSearchParams({ owner, section: section.id, fmt })
    present(await api<Preview>('crypto/preview?' + query, file))
  }
  function present(doc: Preview) {
    if (doc.section !== section.id || doc.owner !== owner) throw Error('导入位置已变化，请重新选择表格。')
    configure(doc.pending ? doc.mapping : undefined)
    setFilter('')
    change(
      Object.fromEntries(
        doc.rows.map((r) => [
          r.key,
          { include: !r.duplicate && !r.error, order: String(r.order), sell: '', sold: '', bought: '' },
        ]),
      ),
    )
    show(doc)
  }
  const submit = task.submit(async () => {
    if (!preview || stale) return
    if (mapping) {
      present(
        await api<Preview>('crypto/map', {
          id: preview.id,
          mapping: mapping.map(({ columns, mode, include, utc, ascending }) => ({
            columns,
            mode,
            include,
            utc,
            ascending,
          })),
        }),
      )
      return
    }
    if (!count || pending.length || preview.pending) return
    const accepted = Object.fromEntries(
      selected.map((r) => {
        const { order, sell, sold, bought } = choices[r.key]
        return [r.key, { order: Number(order), sell, sold, bought, allowDuplicate: !!r.duplicate }]
      }),
    )
    try {
      const result = await mutate('crypto_import', {
        section: section.id,
        id: preview.id,
        rev: preview.rev,
        choices: accepted,
      })
      if (!result.warning) msg('已将 ' + result.count + ' 笔交易导入「' + section.name + '」')
      done()
    } catch (error) {
      // A split can match a prior trade only after the user enters both amounts.
      // Keep the split and all other choices, but require a fresh opt-in on that line.
      if (error instanceof ApiError && error.status === 409) {
        const conflict = selected.find((r) => error.message.startsWith(r.key + ' · '))
        if (conflict) {
          const updated = rows.map((r) => (r === conflict ? { ...r, duplicate: true } : r))
          show({ ...preview, rows: updated })
          patch(conflict.key, { include: false })
          select('review')
          const index = updated
            .filter((r) => r.error || r.duplicate || r.mixed)
            .findIndex((r) => r.key === conflict.key)
          setPage(Math.floor(index / pageSize))
        }
      }
      throw error
    }
  })
  return (
    <Dialog
      title="导入 Crypto 交易"
      desc={section.name + ' · 仅记录交易，账户余额保持不变。'}
      large
      close={close}
    >
      <form
        className="stack compact cryptoImport"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            e.target instanceof HTMLInputElement &&
            ['text', 'number'].includes(e.target.type)
          )
            e.preventDefault()
        }}
      >
        <div className="cryptoFile">
          <Field label="导入账本">
            <Select
              name="导入账本"
              disabled={task.pending}
              values={owners}
              value={owner}
              onChange={(id) => {
                pick(id)
                reset()
              }}
            />
          </Field>
          <Field label="交易表文件">
            <input
              type="file"
              ref={fileInput}
              key={owner}
              accept=".xlsx,.csv,.tsv"
              disabled={task.pending}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void task.run(() => load(file))
                else reset()
              }}
            />
          </Field>
        </div>
        {!preview ? (
          <div className="cryptoSheetHelp">
            <FileSpreadsheet size={26} />
            <div>
              <b>支持 Excel（.xlsx）、UTF-8 CSV 和 TSV</b>
              <p>买卖明细　日期、卖出币种、卖出数量、买入币种、买入数量</p>
              <p>交易所成交　时间、交易对、方向、成交数量、成交价或成交额</p>
              <small>
                首行填写列名，可另加路径、备注和手续费等。可多表导入，合计最多 2,000 行、5
                MB。疑似重复会跳过，确认前不会写入账本。
              </small>
            </div>
          </div>
        ) : mapping ? (
          <CryptoMapping layouts={mapping} change={configure} initial={preview.pending} />
        ) : (
          <>
            <div className="cryptoImportBar">
              <div>
                <strong>
                  {new Set(rows.map((r) => r.sheet)).size} 张表 · {rows.length} 行 · 已选 {selected.length} 行
                </strong>
                <small>
                  混合币种 {rows.filter((r) => r.mixed).length} 行 · 重复{' '}
                  {rows.filter((r) => r.duplicate).length} 行 · 错误 {invalid} 行
                </small>
              </div>
              <button
                type="button"
                className="link"
                disabled={stale || task.pending}
                onClick={() => {
                  task.fail('')
                  configure(preview.mapping)
                }}
              >
                <Columns3 size={15} />
                调整列对应
              </button>
              <Select
                name="筛选预览行"
                value={filter}
                values={{
                  '': '全部记录',
                  review: '混合、重复或错误 · ' + errors.length,
                  same: '同日交易 · ' + same.length,
                  pending: '待确认 · ' + pending.length,
                  selected: '已选记录 · ' + selected.length,
                }}
                onChange={setFilter}
              />
            </div>
            {!!same.length && (
              <small>
                按日期从早到晚计算，有时间按时间排序。仅有日期时优先处理法币投入，其余按各表设置排序。可以调整同日顺序，数字小的先算。
              </small>
            )}
            <div className="cryptoPreview">
              <div className="cryptoPreviewRow cryptoPreviewHead" aria-hidden>
                <span />
                <span>日期 · 原表</span>
                <span>卖出</span>
                <span>买入</span>
                <span>路径 / {currencies[base]}折算</span>
                <span>顺序</span>
              </div>
              {items.map((row) => {
                const c = choices[row.key]
                const update = (next: Partial<Choice>) => patch(row.key, next)
                const valuation = row.values?.[base]
                return (
                  <div key={row.key} className="cryptoPreviewItem" data-active={c.include}>
                    <div className="cryptoPreviewRow">
                      <input
                        type="checkbox"
                        aria-label={(row.duplicate ? '确认重复并导入 ' : '导入 ') + row.key}
                        disabled={!!row.error}
                        checked={c.include}
                        onChange={(e) => update({ include: e.target.checked })}
                      />
                      <div>
                        {row.on}
                        {row.clock && <small>{row.clock.replace(/\.0+$/, '')}</small>}
                        <small>{row.key}</small>
                      </div>
                      <div>
                        <b>{row.error ? row.sold : qty(row.sold)}</b> {row.sell}
                      </div>
                      <div>
                        <b>{row.error ? row.bought : qty(row.bought)}</b> {row.buy}
                      </div>
                      <div>
                        {row.path || '—'}
                        <small title={valuation?.source}>
                          {valuation
                            ? money(valuation.amount, base)
                            : row.mixed
                              ? c.sell
                                ? c.sell === 'split'
                                  ? '已拆分'
                                  : c.sell
                                : '待指定币种'
                              : '待补折算'}
                        </small>
                      </div>
                      <label>
                        <span>顺序</span>
                        <input
                          type="number"
                          aria-label={'同日顺序 ' + row.key}
                          disabled={!c.include}
                          min="1"
                          max="999999"
                          step="1"
                          value={c.order}
                          onChange={(e) => update({ order: e.target.value })}
                        />
                      </label>
                    </div>
                    {(row.note || row.fee) && (
                      <small>
                        {row.fee ? '手续费 ' + row.fee + ' ' + row.feeUnit + '　' : ''}
                        {row.note}
                      </small>
                    )}
                    {row.error && <small className="negative">{row.error} · 此行已跳过</small>}
                    {row.duplicate && (
                      <small className="cryptoWarn">
                        {c.include ? '已确认重复，仍将写入' : '疑似重复，勾选即确认再次导入'}
                      </small>
                    )}
                    {row.mixed && !row.error && c.include && (
                      <div className="cryptoMixed">
                        <Field label={'实际卖出币种 ' + row.key}>
                          <Select
                            name={'实际卖出币种 ' + row.key}
                            value={c.sell}
                            values={{
                              '': '请选择实际币种',
                              ...Object.fromEntries(row.mixed.map((s) => [s, s])),
                              ...(!row.cny && !row.usd && !row.fee ? { split: '拆分为两笔' } : {}),
                            }}
                            onChange={(sell) => update({ sell })}
                          />
                        </Field>
                        {c.sell === 'split' && <Split row={row} choice={c} patch={update} />}
                      </div>
                    )}
                  </div>
                )
              })}
              {!items.length && <p className="cryptoBlank">没有符合条件的记录</p>}
            </div>
            {controls}
            {!!pending.length ? (
              <Note warn>
                <button type="button" className="link" onClick={() => setFilter('pending')}>
                  查看 {pending.length} 行待确认记录
                </button>
                <span>　请确认币种、拆分数量或顺序，也可以取消勾选。</span>
              </Note>
            ) : (
              <small>
                将写入「{owners[owner]}」。缺少成交日行情的记录可稍后补充。
                {!state.demo && '导入前会自动备份。'}
              </small>
            )}
          </>
        )}
        <Actions
          label={
            task.pending
              ? '处理中…'
              : mapping
                ? '应用列设置'
                : preview
                  ? '确认导入 ' + count + ' 笔'
                  : '确认导入'
          }
          disabled={
            !preview ||
            (mapping ? !mapping.some((t) => t.include) : !count || !!pending.length) ||
            stale ||
            task.pending
          }
          cancel={close}
        >
          {mapping && !preview?.pending && (
            <button
              type="button"
              className="link"
              disabled={task.pending}
              onClick={() => {
                configure(undefined)
                task.fail('')
              }}
            >
              返回预览
            </button>
          )}
          {(stale || task.error) && (
            <div className="cryptoFeedback">
              {stale ? <Note warn>账本已更新，请重新预览文件。</Note> : task.alert}
            </div>
          )}
          {preview && (stale || task.error) && (
            <button
              type="button"
              disabled={task.pending}
              className="link"
              onClick={() => {
                const file = fileInput.current?.files?.[0]
                if (file) void task.run(() => load(file))
              }}
            >
              重新预览
            </button>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}
