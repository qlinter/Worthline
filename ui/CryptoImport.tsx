import { notice, tx } from './i18n'
import { qty, sumValues } from './amounts'
import { useRef, useState } from 'react'
import { FileSpreadsheet, Columns3 } from 'lucide-react'
import { api, ApiError } from './api'
import {
  Actions,
  Dialog,
  Field,
  FilePicker,
  Note,
  Select,
  useBook,
  usePagination,
  useTask,
  useWindowGuard,
} from './shared'
import { memberOptions } from './accountFields'
import { tradeDollars, tradeLabel, type JournalRow, type Trade } from './crypto'

import type { Section } from './specials'
import { CryptoMapping, type Layout } from './CryptoMapping'

type Row = JournalRow & {
  key: string
  mixed?: string[]
  duplicate?: boolean
  sheet: string
  error?: string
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
  legacyDays: string[]
}
type Choice = { include: boolean; sell: string; sold: string; bought: string }
const pageSize = 10

type DayOrder = {
  on: string
  rows: (Pick<Trade, 'kind' | 'clock' | 'sell' | 'sold' | 'buy' | 'bought'> & { incoming: boolean })[]
  byTime: number[] | null
}

function OrderReview({
  days,
  decisions,
  decide,
}: {
  days: DayOrder[]
  decisions: Record<string, string>
  decide: (next: Record<string, string>) => void
}) {
  const [on, pick] = useState(() => (days.find((d) => d.byTime) || days[0]).on)
  const day = days.find((d) => d.on === on)!
  const mode = decisions[on] || ''
  const sequence = mode === 'time' && day.byTime ? day.byTime.map((i) => day.rows[i]) : day.rows
  const { items, offset, controls, setPage } = usePagination(sequence, pageSize)
  const unresolved = days.filter((d) => d.byTime && !decisions[d.on])
  return (
    <section className="stack compact" aria-label={tx('入账顺序')}>
      <div className="row wrap spaced">
        <b>
          {tx('入账顺序')}
          {days.length === 1 ? ' · ' + on : ''}
        </b>
        {days.length > 1 && !!unresolved.length && (
          <button
            className="link"
            type="button"
            onClick={() => {
              pick(unresolved[0].on)
              setPage(0)
            }}
          >
            {tx('还有')} {unresolved.length} {tx('天待选择')}
          </button>
        )}
      </div>
      {(days.length > 1 || day.byTime) && (
        <div className="formGrid">
          {days.length > 1 && (
            <Field label={tx('交易日期')}>
              <Select
                name={tx('核对交易日期')}
                value={on}
                values={Object.fromEntries(
                  days.map((d) => [d.on, d.on + (d.byTime && !decisions[d.on] ? tx(' · 待选择') : '')]),
                )}
                onChange={(v) => {
                  pick(v)
                  setPage(0)
                }}
              />
            </Field>
          )}
          {day.byTime && (
            <Field label={tx('同日成交顺序')}>
              <Select
                name={tx('同日成交顺序')}
                value={mode}
                values={{
                  '': tx('请选择 · 当前展示原顺序'),
                  time: tx('按成交时间重排'),
                  keep: tx('保留旧版顺序'),
                }}
                onChange={(v) => {
                  decide({ ...decisions, [on]: v })
                  setPage(0)
                }}
              />
            </Field>
          )}
        </div>
      )}
      {day.byTime && (
        <Note warn>{tx('旧版顺序与成交时间不同，可能影响成本和已实现盈亏。仅重排有时间的成交。')}</Note>
      )}
      <div className="cryptoPreview">
        {items.map((row, i) => (
          <div className="executionRow" key={i}>
            <small>{offset + i + 1}</small>
            <span>{row.clock?.replace(/\.0+$/, '') || tx('无时间')}</span>
            <b>{tradeLabel(row)}</b>
            <small>{row.incoming ? tx('本次导入') : tx('已有记录')}</small>
          </div>
        ))}
      </div>
      {controls}
    </section>
  )
}

// Show the exact remainder without converting a token amount to a JS float.
function remainder(total: string, part: string) {
  const pattern = /^(?:\d+\.?\d*|\.\d+)$/
  if (!pattern.test(part) || part.length > 64 || !pattern.test(total)) return ''
  if (!/[1-9]/.test(part)) return ''
  const left = sumValues([total, '-' + part])
  if (left.startsWith('-') || !/[1-9]/.test(left)) return ''
  return left.includes('.') ? left.replace(/0+$/, '').replace(/\.$/, '') : left
}

const needsReview = (row: Row) => row.error || row.duplicate || row.mixed

function incomplete(row: Row, choice: Choice) {
  if (!choice.include) return false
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
      <Field label={tx('{0} 卖出数量', first)}>
        <input
          maxLength={64}
          inputMode="decimal"
          value={choice.sold}
          placeholder={tx('{0} 以内', row.sold)}
          onChange={(e) => patch({ sold: e.target.value })}
        />
      </Field>
      <Field label={tx('{0} 对应买入 {1}', first, row.buy)}>
        <input
          maxLength={64}
          inputMode="decimal"
          value={choice.bought}
          placeholder={tx('{0} 以内', row.bought)}
          onChange={(e) => patch({ bought: e.target.value })}
        />
      </Field>
      <small>
        {sell && buy
          ? qty(sell) + ' ' + second + ' → ' + qty(buy) + ' ' + row.buy
          : tx('两项都应大于零且小于原数量，余量计入 {0}。', second)}
      </small>
    </div>
  )
}

export function CryptoImport({
  section,
  close,
  done,
}: {
  section: Section
  close: () => void
  done: () => void
}) {
  const { scope, state, mutate, msg } = useBook()
  const owners = scope === 'family' ? memberOptions(state) : { [scope]: state.owners[scope] }
  const [owner, pick] = useState(Object.keys(owners)[0])
  const [preview, show] = useState<Preview>()
  const [mapping, configure] = useState<Layout[]>()
  const [order, reviewOrder] = useState<DayOrder[]>()
  const [decisions, decide] = useState<Record<string, string>>({})
  const [choices, change] = useState<Record<string, Choice>>({})
  const [filter, select] = useState('')
  const task = useTask()
  const fileInput = useRef<HTMLInputElement>(null)
  // Keep a row mounted while the user finishes typing both sides of a split.
  const [reviewKeys, review] = useState(new Set<string>())
  const rows = preview?.rows || []
  const selected = rows.filter((r) => choices[r.key].include)
  const checkOrder = !order && selected.some((r) => r.clock && preview?.legacyDays.includes(r.on))
  const missingOrder = order?.some((day) => day.byTime && !decisions[day.on])
  const count = selected.length + selected.filter((r) => choices[r.key].sell === 'split').length
  const pending = rows.filter((r) => incomplete(r, choices[r.key]))
  const invalid = rows.filter((r) => r.error).length
  const errors = rows.filter(needsReview)
  const shown =
    filter === 'review'
      ? errors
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
    reviewOrder(undefined)
    decide({})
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
      throw Error(tx('请选择 5 MB 以内的 .xlsx、UTF-8 CSV 或 TSV 文件'))
    const fmt = /\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv'
    const query = new URLSearchParams({ owner, section: section.id, fmt })
    present(await api<Preview>('crypto/preview?' + query, file))
  }
  function present(doc: Preview) {
    if (doc.section !== section.id || doc.owner !== owner) throw Error(tx('导入位置已变化，请重新选择表格。'))
    configure(doc.pending ? doc.mapping : undefined)
    setFilter('')
    change(
      Object.fromEntries(
        doc.rows.map((r) => [r.key, { include: !r.duplicate && !r.error, sell: '', sold: '', bought: '' }]),
      ),
    )
    show(doc)
  }
  async function apply(viewOrder = false) {
    if (!preview || stale) return
    if (mapping) {
      present(
        await api<Preview>('crypto/map', {
          id: preview.id,
          mapping: mapping.map(({ columns, mode, include, utc }) => ({
            columns,
            mode,
            include,
            utc,
          })),
        }),
      )
      return
    }
    if (!count || pending.length || preview.pending || missingOrder) return
    const accepted = Object.fromEntries(
      selected.map((r) => {
        const { sell, sold, bought } = choices[r.key]
        return [r.key, { sell, sold, bought, allowDuplicate: !!r.duplicate }]
      }),
    )
    try {
      const data = {
        section: section.id,
        id: preview.id,
        rev: preview.rev,
        choices: accepted,
      }
      if (viewOrder || checkOrder) {
        const days = await api<DayOrder[]>('crypto/order', data)
        reviewOrder(days)
        decide({})
        return
      }
      const result = await mutate('crypto_import', { ...data, orders: decisions })
      if (!result.warning) msg(tx('已将 {0} 笔交易导入「{1}」', result.count, section.name))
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
          const index = updated.filter(needsReview).findIndex((r) => r.key === conflict.key)
          setPage(Math.floor(index / pageSize))
        }
      }
      throw error
    }
  }
  return (
    <Dialog
      title={tx('导入 Crypto 交易')}
      desc={order ? section.name + ' · ' + owners[owner] : section.name}
      large
      close={close}
    >
      <form
        className="stack compact cryptoImport"
        onSubmit={task.submit(() => apply())}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            e.target instanceof HTMLInputElement &&
            ['text', 'number', 'checkbox'].includes(e.target.type)
          )
            e.preventDefault()
        }}
      >
        <div className="cryptoFile" hidden={!!order}>
          <Field label={tx('导入账本')}>
            <Select
              name={tx('导入账本')}
              disabled={task.pending}
              values={owners}
              value={owner}
              onChange={(id) => {
                pick(id)
                reset()
              }}
            />
          </Field>
          <FilePicker
            label={tx('交易表文件')}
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
        </div>
        {!preview ? (
          <div className="cryptoSheetHelp">
            <FileSpreadsheet size={26} />
            <div>
              <b>{tx('支持 Excel（.xlsx）、UTF-8 CSV 和 TSV')}</b>
              <p>{tx('买卖明细　日期、卖出币种、卖出数量、买入币种、买入数量')}</p>
              <p>{tx('交易所成交　时间、交易对、方向、成交数量、成交价或成交额')}</p>
              <small>
                {tx(
                  '日期和时间可合列或分列，可另加路径、备注和手续费。可多表导入，合计最多 2,000 行、5 MB。疑似重复会跳过，确认前不会写入账本。',
                )}
              </small>
            </div>
          </div>
        ) : mapping ? (
          <CryptoMapping layouts={mapping} change={configure} initial={preview.pending} />
        ) : order ? (
          <OrderReview days={order} decisions={decisions} decide={decide} />
        ) : (
          <>
            <div className="cryptoImportBar">
              <div>
                <strong>
                  {new Set(rows.map((r) => r.sheet)).size} {tx('张表 ·')} {rows.length} {tx('行 · 已选')}{' '}
                  {selected.length} {tx('行')}
                </strong>
                <small>
                  {tx('混合币种')} {rows.filter((r) => r.mixed).length} {tx('行 · 重复')}{' '}
                  {rows.filter((r) => r.duplicate).length} {tx('行 · 错误')} {invalid} {tx('行')}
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
                {tx('调整列对应')}
              </button>
              {!checkOrder && (
                <button
                  type="button"
                  className="link"
                  disabled={!count || !!pending.length || stale || task.pending}
                  onClick={() => void task.run(() => apply(true))}
                >
                  {tx('查看入账顺序')}
                </button>
              )}
              <Select
                name={tx('筛选预览行')}
                value={filter}
                values={{
                  '': tx('全部记录'),
                  review: tx('混合、重复或错误 · ') + errors.length,
                  pending: tx('待确认 · ') + pending.length,
                  selected: tx('已选记录 · ') + selected.length,
                }}
                onChange={setFilter}
              />
            </div>
            {preview.mapping
              .filter((m) => m.include && m.unusedTimes.length > 0)
              .map((m) => (
                <Note key={m.sheet} warn>
                  「{m.sheet}
                  {tx('」的')} {m.unusedTimes.join(tx('、'))} {tx('列未用于成交时间。需要时请调整列对应。')}
                </Note>
              ))}
            <div className="cryptoPreview" inert={task.pending}>
              <div className="cryptoPreviewRow cryptoPreviewHead" aria-hidden>
                <span />
                <span>{tx('日期 · 原表')}</span>
                <span>{tx('卖出')}</span>
                <span>{tx('买入')}</span>
                <span>{tx('路径 / 美元折算')}</span>
              </div>
              {items.map((row) => {
                const c = choices[row.key]
                const update = (next: Partial<Choice>) => patch(row.key, next)
                const valuation = row.values?.USD
                return (
                  <div key={row.key} className="cryptoPreviewItem" data-active={c.include}>
                    <div className="cryptoPreviewRow">
                      <input
                        type="checkbox"
                        aria-label={(row.duplicate ? tx('确认重复并导入 ') : tx('导入 ')) + row.key}
                        disabled={!!row.error}
                        checked={c.include}
                        onChange={(e) => update({ include: e.target.checked })}
                      />
                      <div>
                        {row.on}
                        {row.clock && <small>{row.clock.replace(/\.0+$/, '')}</small>}
                        <small>{row.key}</small>
                      </div>
                      <div data-label={tx('卖出')}>
                        <b>{row.error ? row.sold : qty(row.sold)}</b> {row.sell}
                      </div>
                      <div data-label={tx('买入')}>
                        <b>{row.error ? row.bought : qty(row.bought)}</b> {row.buy}
                      </div>
                      <div>
                        {row.path || '—'}
                        <small title={notice(valuation?.source)}>
                          {valuation
                            ? tradeDollars(valuation)
                            : row.mixed
                              ? c.sell
                                ? c.sell === 'split'
                                  ? tx('已拆分')
                                  : c.sell
                                : tx('待指定币种')
                              : tx('待补折算')}
                        </small>
                      </div>
                    </div>
                    {(row.note || row.fee) && (
                      <small>
                        {row.fee ? tx('手续费 {0} {1}　', row.fee, row.feeUnit) : ''}
                        {row.note}
                      </small>
                    )}
                    {row.error && (
                      <small className="negative">
                        {row.error} {tx('· 此行已跳过')}
                      </small>
                    )}
                    {row.duplicate && (
                      <small className="cryptoWarn">
                        {c.include ? tx('已确认重复，仍将写入') : tx('疑似重复，勾选即确认再次导入')}
                      </small>
                    )}
                    {row.mixed && !row.error && c.include && (
                      <div className="cryptoMixed">
                        <Field label={tx('实际卖出币种 {0}', row.key)}>
                          <Select
                            name={tx('实际卖出币种 {0}', row.key)}
                            value={c.sell}
                            values={{
                              '': tx('请选择实际币种'),
                              ...Object.fromEntries(row.mixed.map((s) => [s, s])),
                              ...(!row.usd && !row.fee ? { split: tx('拆分为两笔') } : {}),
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
              {!items.length && <p className="cryptoBlank">{tx('没有符合条件的记录')}</p>}
            </div>
            {controls}
            {!!pending.length ? (
              <Note warn>
                <button type="button" className="link" onClick={() => setFilter('pending')}>
                  {tx('查看')} {pending.length} {tx('行待确认记录')}
                </button>
                <span>　{tx('请确认币种和拆分数量，或取消勾选。')}</span>
              </Note>
            ) : (
              <small>
                {tx('将写入「')}
                {owners[owner]}
                {tx('」。缺少成交日行情的记录可稍后补充。')}
                {!state.demo && tx('导入前会自动备份。')}
              </small>
            )}
          </>
        )}
        <Actions
          label={
            task.pending
              ? tx('处理中…')
              : mapping
                ? tx('应用列设置')
                : checkOrder
                  ? tx('核对同日顺序')
                  : preview
                    ? tx('确认导入 {0} 笔', count)
                    : tx('确认导入')
          }
          disabled={
            !preview ||
            !!missingOrder ||
            (mapping ? !mapping.some((t) => t.include) : !count || !!pending.length) ||
            stale ||
            task.pending
          }
          cancel={close}
        >
          {(mapping || order) && !preview?.pending && (
            <button
              type="button"
              className="link"
              disabled={task.pending}
              onClick={() => {
                configure(undefined)
                reviewOrder(undefined)
                decide({})
                task.fail('')
              }}
            >
              {tx('返回预览')}
            </button>
          )}
          {(stale || task.error) && (
            <div className="cryptoFeedback">
              {stale ? <Note warn>{tx('账本已更新，请重新预览文件。')}</Note> : task.alert}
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
              {tx('重新预览')}
            </button>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}
