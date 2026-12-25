import { money } from './amounts'
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import {
  Actions,
  Dialog,
  Field,
  Note,
  Select,
  Tabs,
  crypto,
  useBook,
  useTask,
  useWindowGuard,
} from './shared'
import { tradeKinds, currencies, tradeLabel, type Base, type Journal, type Trade } from './crypto'

import type { Section } from './specials'

const tips = {
  trade: '',
  opening: '',
  transfer: '仅记录自己钱包之间的转移，转账数量不含手续费。只扣除手续费，不增加投入。',
  reward: '按零成本增加数量，不增加净投入，可用于记录质押收益、返佣或空投。',
  deposit: '代币从组合外转入，按转入时的价值计入投入。自有钱包之间转账请选择「钱包互转」。',
  withdraw: '代币转到组合外，按转出时的价值计入回收。自有钱包之间转账请选择「钱包互转」。',
}
export type Editing = {
  journal: Journal
  row?: Trade
  remove?: boolean
  initial?: { book: string; unit: string }
}

export function TradeDialog({
  section,
  selection,
  base,
  close,
  done,
}: {
  section: Section
  selection: Editing
  base: Base
  close: () => void
  done: () => void
}) {
  const { state, scope, mutate } = useBook()
  const { row, journal, remove, initial } = selection
  const { today, owners, members } = state
  const task = useTask()
  const portfolios = state.specialLinks.filter((s) => s.kind === 'crypto')
  const custom = (section.tokens || []).map((t) => t.symbol)
  const tokens = [...crypto, ...custom]
  const units = [...state.units, ...custom]
  const owner = initial?.book ?? row?.book ?? (scope === 'family' ? members[0] : scope)
  const [form, set] = useState({
    book: owner,
    targetSection: section.id,
    kind: row?.kind ?? (initial ? 'opening' : 'trade'),
    on: row?.on || today,
    order: row?.order.toString() ?? '',
    sell: row?.sell || base,
    sold: row?.sold || '',
    buy: initial?.unit ?? row?.buy ?? 'BTC',
    bought: row?.bought || '',
    path: row?.path || '',
    note: row?.note || '',
    fee: row?.fee && row.fee !== '0' ? row.fee : '',
    feeUnit: row?.feeUnit || '',
    cny: row?.cny || '',
    usd: row?.usd || '',
    refresh: false,
  })
  const [duplicate, allow] = useState(false)
  const [changed, dirty] = useState(false)
  useWindowGuard(changed)
  const patch = (change: Partial<typeof form>) => {
    task.fail('')
    dirty(true)
    allow(false)
    set((f) => ({ ...f, ...change }))
  }
  const stale = state.rev !== journal.rev
  const opening = form.kind === 'opening',
    transfer = form.kind === 'transfer',
    reward = form.kind === 'reward',
    trading = form.kind === 'trade'
  const moving = form.targetSection !== section.id
  const sameDay = moving
    ? []
    : journal.rows.filter((r) => r.on === form.on && r.book === form.book && r.id !== row?.id)
  const feeUnits = [...(trading ? [form.sell] : []), form.buy, ...tokens]
  const feeUnit = feeUnits.includes(form.feeUnit) ? form.feeUnit : feeUnits[0]
  const save = task.submit(async () => {
    if (remove && row) {
      await mutate(
        'crypto_delete',
        { rev: journal.rev, section: section.id, id: row.id, confirm: true },
        '投资记录已删除',
      )
    } else {
      await mutate(
        'crypto_trade',
        {
          ...form,
          section: section.id,
          id: row?.id,
          rev: journal.rev,
          allowDuplicate: duplicate,
          fee: opening || reward ? '' : form.fee,
          feeUnit,
          order: form.order ? Number(form.order) : undefined,
        },
        moving
          ? '已移至「' + portfolios.find((s) => s.id === form.targetSection)?.name + '」'
          : row
            ? '投资记录已更新'
            : '投资记录已保存',
      )
    }
    done()
  })
  function leg(buy: boolean) {
    const label = !trading ? '代币' : buy ? '买入' : '卖出'
    const key = buy ? 'buy' : 'sell'
    const amountKey = buy ? 'bought' : 'sold'
    return (
      <div className="tradeLeg">
        <Field label={label}>
          <Select
            name={label}
            value={form[key]}
            values={trading ? units : tokens}
            onChange={(v) => patch({ [key]: v, feeUnit: '', cny: '', usd: '' })}
          />
        </Field>
        <Field label={trading ? label + '数量' : opening ? '期初数量' : reward ? '奖励数量' : '转账数量'}>
          <input
            required
            inputMode="decimal"
            placeholder="0"
            value={form[amountKey]}
            onChange={(e) => patch({ [amountKey]: e.target.value })}
          />
        </Field>
      </div>
    )
  }
  function basis(unit: Base) {
    const key = unit === 'USD' ? 'usd' : 'cny'
    const known = trading && (unit === form.sell || unit === form.buy)
    return (
      <Field label={currencies[unit] + (opening ? '期初成本' : '总额')}>
        <input
          inputMode="decimal"
          readOnly={known}
          value={known ? (unit === form.sell ? form.sold : form.bought) : form[key]}
          placeholder={opening ? '待补成本' : '按成交日折算'}
          onChange={(e) => patch({ [key]: e.target.value })}
        />
      </Field>
    )
  }
  return (
    <Dialog
      title={remove ? '删除投资记录？' : row ? '编辑投资记录' : initial ? '补记期初持仓' : '新增投资记录'}
      desc={section.name}
      close={close}
    >
      <form className="stack compact cryptoEditor" onSubmit={save}>
        {remove && row ? (
          <>
            <div className="cryptoReview">
              <small>
                {state.bookNames[row.book]} · {row.on} · {row.path || '未填路径'}
              </small>
              <strong>{tradeLabel(row)}</strong>
            </div>
            <Note warn>
              删除后将重算后续持仓、成本和盈亏。账户余额和月报保持不变。{!state.demo && '删除前会自动备份。'}
            </Note>
          </>
        ) : (
          <>
            <Tabs
              items={tradeKinds}
              value={form.kind}
              onChange={(kind) =>
                kind !== form.kind &&
                patch({
                  kind: kind as Trade['kind'],
                  sell: base,
                  sold: '',
                  buy: tokens.includes(form.buy) ? form.buy : 'BTC',
                  bought: '',
                  fee: '',
                  feeUnit: '',
                  cny: '',
                  usd: '',
                })
              }
            />
            {row && portfolios.length > 1 && (
              <>
                <Field label="所属专项">
                  <Select
                    name="所属专项"
                    values={Object.fromEntries(portfolios.map((s) => [s.id, s.name]))}
                    value={form.targetSection}
                    onChange={(targetSection) =>
                      patch({
                        targetSection,
                        order: targetSection === section.id ? row.order.toString() : '',
                      })
                    }
                  />
                </Field>
                {moving && (
                  <Note warn>
                    保存后，此记录将从「{section.name}
                    」移到所选专项，两边都会重新计算。自定义代币需在目标专项中添加。
                  </Note>
                )}
              </>
            )}
            {tips[form.kind] && <Note>{tips[form.kind]}</Note>}
            <div className="formGrid">
              <Field label="所属账本">
                <Select
                  name="所属账本"
                  value={form.book}
                  values={
                    row
                      ? owners
                      : Object.fromEntries(
                          Object.entries(owners).filter(([id]) => scope !== 'family' || members.includes(id)),
                        )
                  }
                  onChange={(book) => patch({ book, order: '' })}
                />
              </Field>
              <Field label="日期">
                <input
                  type="date"
                  required
                  max={today}
                  value={form.on}
                  onChange={(e) => patch({ on: e.target.value, order: '' })}
                />
              </Field>
            </div>
            <div className="cryptoLegs">
              {trading && (
                <>
                  {leg(false)}
                  <ArrowRight size={18} aria-hidden />
                </>
              )}
              {leg(true)}
            </div>
            <div className="formGrid">
              <Field label="路径">
                <input
                  maxLength={120}
                  placeholder={transfer ? '钱包 A → 钱包 B' : '交易所或钱包，选填'}
                  value={form.path}
                  onChange={(e) => patch({ path: e.target.value })}
                />
              </Field>
              <Field label="同日顺序">
                <input
                  type="number"
                  min="1"
                  max="999999"
                  step="1"
                  placeholder={opening ? '先于当日交易' : '自动排在当日最后'}
                  value={form.order}
                  onChange={(e) => patch({ order: e.target.value })}
                />
              </Field>
            </div>
            {!!sameDay.length && (
              <details className="cryptoDetails">
                <summary>同日另有 {sameDay.length} 笔 · 按顺序从小到大计算，期初优先</summary>
                {sameDay
                  .slice()
                  .reverse()
                  .map((t) => (
                    <small key={t.id}>
                      #{t.order}　{tradeLabel(t)}
                    </small>
                  ))}
              </details>
            )}
            {reward ? null : opening ? (
              <>
                <div className="formGrid">
                  {basis('CNY')}
                  {basis('USD')}
                </div>
                <small>填写期初持仓的总成本，计入盈亏基准。留空为未知，明确零成本可填 0。</small>
              </>
            ) : (
              <>
                <details
                  className="cryptoDetails"
                  open={
                    (!transfer && !trading) ||
                    (!!row && (!!row.cny || !!row.usd || !!form.fee || !row.values[base]))
                  }
                >
                  <summary>
                    {transfer ? '手续费' : trading ? '成交折算与手续费' : '转账估值与手续费'} · 选填
                  </summary>
                  <div className="stack compact">
                    {!transfer && (
                      <>
                        <div className="formGrid">
                          {basis('CNY')}
                          {basis('USD')}
                        </div>
                        <small>
                          {trading
                            ? '填写不含手续费的成交总额。法币实数自动带入。'
                            : '填写不含手续费的转账价值。'}
                          留空时使用当日行情，缺少依据时显示待补。
                        </small>
                      </>
                    )}
                    <div className="formGrid">
                      <Field label="手续费">
                        <input
                          inputMode="decimal"
                          placeholder="0"
                          value={form.fee}
                          onChange={(e) => patch({ fee: e.target.value })}
                        />
                      </Field>
                      <Field label="手续费币种">
                        <Select
                          name="手续费币种"
                          value={feeUnit}
                          values={[...new Set(feeUnits)]}
                          onChange={(feeUnit) => patch({ feeUnit })}
                        />
                      </Field>
                    </div>
                    <small>
                      {trading
                        ? '卖出币种另付，买入币种从到账数量扣除。'
                        : form.kind === 'deposit'
                          ? '转入币种手续费从到账数量扣除。'
                          : '手续费按额外支出扣除。'}
                      其他代币费用从对应持仓扣除。数量已含费用时请勿重复填写。
                    </small>
                  </div>
                </details>
              </>
            )}
            {row && !transfer && !reward && (
              <div className="cryptoReview">
                {(['CNY', 'USD'] as const).map((unit) => {
                  const val = row.values[unit]
                  return (
                    <small key={unit}>
                      原{currencies[unit]}折算　{val ? money(val.amount, unit) + ' · ' + val.source : '待补'}
                    </small>
                  )
                })}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.refresh}
                    onChange={(e) => patch({ refresh: e.target.checked })}
                  />
                  用成交日行情重取未手填的折算额
                </label>
              </div>
            )}
            <Field label="备注">
              <input
                maxLength={600}
                value={form.note}
                placeholder="可记录成交依据"
                onChange={(e) => patch({ note: e.target.value })}
              />
            </Field>
            {row?.sheet && (
              <small>
                原表　{row.sheet} · 第 {row.line} 行
              </small>
            )}
            {form.book !== owner && (
              <Note warn>保存后这笔交易将归入「{owners[form.book]}」，请核对两个账本的持仓。</Note>
            )}
          </>
        )}
        <Actions
          label={remove ? '确认删除' : row ? '保存修改' : '保存记录'}
          cancel={close}
          disabled={stale || task.pending}
        >
          {(task.error || stale) && (
            <div className="cryptoFeedback">
              {stale ? <Note warn>账本已更新，请重新打开交易记录后再操作。</Note> : task.alert}
              {!stale && !remove && task.error.includes('相同交易') && (
                <label className="check">
                  <input type="checkbox" checked={duplicate} onChange={(e) => allow(e.target.checked)} />
                  已核对重复提示，确为另一笔成交
                </label>
              )}
            </div>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}
