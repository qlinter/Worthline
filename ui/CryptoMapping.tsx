import { useState } from 'react'
import { Columns3 } from 'lucide-react'
import { Field, Note, Select } from './shared'

export type Layout = {
  sheet: string
  headers: string[]
  sample: string[]
  count: number
  columns: Record<string, number>
  mode: 'legs' | 'pair'
  utc: boolean
  ascending: boolean
  include: boolean
}

const legs = { sell: '卖出币种', sold: '卖出数量', buy: '买入币种', bought: '买入数量' }
const pair = { pair: '交易对', side: '买卖方向', quantity: '成交数量', price: '成交价', gross: '成交额' }
const extra = {
  path: '路径',
  note: '备注',
  fee: '手续费',
  feeUnit: '手续费币种',
  cny: '人民币总额',
  usd: '美元总额',
  order: '同日顺序',
}
function incomplete(t: Layout) {
  const c = t.columns
  return (
    t.include &&
    (!t.count ||
      c.on === undefined ||
      (t.mode === 'legs'
        ? Object.keys(legs).some((k) => c[k] === undefined)
        : [c.pair, c.side, c.quantity, c.price ?? c.gross].some((value) => value === undefined)))
  )
}

export function CryptoMapping({
  layouts,
  change,
  initial,
}: {
  layouts: Layout[]
  change: (rows: Layout[]) => void
  initial: boolean
}) {
  const [active, pick] = useState(() => Math.max(0, layouts.findIndex(incomplete)))
  const row = layouts[active]
  const set = (v: Partial<Layout>) => change(layouts.map((s, i) => (i === active ? { ...s, ...v } : s)))
  const options = [['', '未指定'], ...row.headers.map((h, i) => [String(i), i + 1 + ' · ' + (h || '无列名')])]
  function fields(labels: Record<string, string>) {
    return (
      <div className="mappingFields">
        {Object.entries(labels).map(([key, label]) => {
          const index = row.columns[key]
          return (
            <Field key={key} label={label}>
              <select
                aria-label={label + '对应列'}
                value={index ?? ''}
                onChange={(e) => {
                  const columns = { ...row.columns }
                  if (!e.target.value) delete columns[key]
                  else columns[key] = Number(e.target.value)
                  set({ columns })
                }}
              >
                {options.map(([value, text]) => (
                  <option value={value} key={value}>
                    {text}
                  </option>
                ))}
              </select>
              <small title={row.sample[index]}>示例　{row.sample[index] || '—'}</small>
            </Field>
          )
        })}
      </div>
    )
  }
  return (
    <div className="mapping stack compact">
      <div className="row spaced wrap">
        <h3>
          <Columns3 size={16} /> 列对应
        </h3>
        <small>
          已选 {layouts.filter((t) => t.include).length} / {layouts.length} 张表
        </small>
      </div>
      {initial ? (
        <Note>部分列名未能识别。请按第一条数据调整对应列，也可以跳过无关的工作表。</Note>
      ) : (
        <small>应用后会重新生成预览，原来的勾选、顺序和拆分会重置。</small>
      )}
      <div className="mappingPicker">
        <Field label="工作表">
          <Select
            name="选择工作表"
            value={String(active)}
            values={Object.fromEntries(
              layouts.map((t, i) => [
                i,
                t.sheet +
                  ' · ' +
                  t.count +
                  ' 行' +
                  (!t.include ? ' · 跳过' : incomplete(t) ? ' · 待设置' : ''),
              ]),
            )}
            onChange={(v) => pick(Number(v))}
          />
        </Field>
        <label className="check">
          <input type="checkbox" checked={row.include} onChange={(e) => set({ include: e.target.checked })} />
          使用这张表
        </label>
      </div>
      {row.include && (
        <div key={active} className="stack compact">
          <div className="mappingFields">
            <Field label="交易格式">
              <Select
                name="交易格式"
                values={{ legs: '卖出与买入分列', pair: '交易对与买卖方向' }}
                value={row.mode}
                onChange={(v) => set({ mode: v as Layout['mode'] })}
              />
            </Field>
            <Field label="时间口径">
              <Select
                name="时间口径"
                values={{ local: '北京时间', utc: 'UTC 转北京时间' }}
                value={row.utc ? 'utc' : 'local'}
                onChange={(v) => set({ utc: v === 'utc' })}
              />
            </Field>
            <Field label="同日无时间时">
              <Select
                name="同日无时间时"
                values={{ newest: '从下往上', oldest: '从上往下' }}
                value={row.ascending ? 'oldest' : 'newest'}
                onChange={(v) => set({ ascending: v === 'oldest' })}
              />
            </Field>
          </div>
          <small>
            {row.mode === 'pair'
              ? '交易对示例 BTC/USDT，方向填写 BUY 或 SELL。成交价、成交额至少选一列，两者都有时优先用成交额。'
              : '按实际支付和收到的两个币种填写，两边的数量均使用正数。'}{' '}
            日期按年、月、日排列。
          </small>
          {fields({ on: '日期或时间', ...(row.mode === 'pair' ? pair : legs) })}
          <details>
            <summary>选填列 · 手续费、路径、备注与折算</summary>
            {fields(extra)}
          </details>
        </div>
      )}
    </div>
  )
}
