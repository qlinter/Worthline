import { notice, tx } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import {
  Actions,
  Dialog,
  Field,
  Note,
  Select,
  marketSymbols,
  useBook,
  useTask,
  useWindowGuard,
} from './shared'
import { memberOptions } from './accountFields'
import { tradeDollars, tradeKinds, tradeLabel, type Trade } from './crypto'

import type { Section } from './specials'

const tips = {
  trade: '',
  opening: '',
  transfer: '自有钱包之间转账，只有手续费会减少持仓。',
  reward: '按零成本计入持仓。',
  deposit: '组合外转入，按转入时的价值计入投入。',
  withdraw: '转到组合外，按转出时的价值计入回收。',
}
export type Editing = {
  rev: number
  row?: Trade
  remove?: boolean
  initial?: { book: string; unit: string }
}

export function TradeDialog({
  section,
  selection,
  close,
  done,
}: {
  section: Section
  selection: Editing
  close: () => void
  done: () => void
}) {
  const { state, scope, mutate } = useBook()
  const { row, rev, remove, initial } = selection
  const { today, owners, members } = state
  const task = useTask()
  const portfolios = state.specialLinks.filter((s) => s.kind === 'crypto')
  const custom = (section.tokens || []).map((t) => t.symbol)
  const retired = row
    ? [
        ...new Set(
          [row.buy, row.sell, row.feeUnit || ''].filter((unit) => state.currencies[unit]?.enabled === false),
        ),
      ]
    : []
  const tokens = [
    ...marketSymbols(state, 'coin'),
    ...custom,
    ...retired.filter((unit) => state.currencies[unit].kind === 'coin'),
  ]
  const units = [...state.units, ...custom, ...retired]
  const owner = initial?.book ?? row?.book ?? (scope === 'family' ? members[0] : scope)
  const [form, set] = useState({
    book: owner,
    targetSection: section.id,
    kind: row?.kind ?? (initial ? 'opening' : 'trade'),
    on: row?.on || today,
    sell: row?.sell || 'USD',
    sold: row?.sold || '',
    buy: initial?.unit ?? row?.buy ?? tokens[0] ?? '',
    bought: row?.bought || '',
    path: row?.path || '',
    note: row?.note || '',
    fee: row?.fee && row.fee !== '0' ? row.fee : '',
    feeUnit: row?.feeUnit || '',
    usd: row?.usd || '',
    refresh: false,
  })
  const extras = useRef<HTMLDetailsElement>(null)
  const [choosing, choose] = useState(false)
  const [duplicate, allow] = useState(false)
  const [changed, dirty] = useState(false)
  useWindowGuard(changed)
  const patch = (change: Partial<typeof form>) => {
    task.fail('')
    dirty(true)
    allow(false)
    set((f) => ({ ...f, ...change }))
  }
  const stale = state.rev !== rev
  const opening = form.kind === 'opening',
    transfer = form.kind === 'transfer',
    reward = form.kind === 'reward',
    trading = form.kind === 'trade'
  const moving = form.targetSection !== section.id
  const direct = trading && (form.sell === 'USD' || form.buy === 'USD')
  const needsValue = !transfer && !reward && !direct
  const feeUnits = [...new Set([...(trading ? [form.sell] : []), form.buy, ...tokens])]
  const feeUnit = form.feeUnit || feeUnits[0]
  // A collapsed field must never cause an existing fee to change currency.
  const invalidFeeUnit = !feeUnits.includes(feeUnit)
  useEffect(() => {
    if ((invalidFeeUnit || /手续费|fee/i.test(task.error)) && extras.current) extras.current.open = true
  }, [invalidFeeUnit, task.error])
  const save = task.submit(async () => {
    if (remove && row) {
      await mutate(
        'crypto_delete',
        { rev, section: section.id, id: row.id, confirm: true },
        tx('投资记录已删除'),
      )
    } else {
      await mutate(
        'crypto_trade',
        {
          ...form,
          section: section.id,
          id: row?.id,
          rev,
          allowDuplicate: duplicate,
          fee: opening || reward ? '' : form.fee,
          feeUnit,
        },
        moving
          ? tx('已移至「{0}」', portfolios.find((s) => s.id === form.targetSection)?.name)
          : row
            ? tx('投资记录已更新')
            : tx('投资记录已保存'),
      )
    }
    done()
  })
  function leg(buy: boolean) {
    const label = tx(!trading ? '代币' : buy ? '买入' : '卖出')
    const key = buy ? 'buy' : 'sell'
    const amountKey = buy ? 'bought' : 'sold'
    return (
      <div className="tradeLeg">
        <Field label={label}>
          <Select
            name={label}
            value={form[key]}
            values={trading ? units : tokens}
            onChange={(v) => patch({ [key]: v, feeUnit: form.fee.trim() ? feeUnit : '', usd: '' })}
          />
        </Field>
        <Field
          label={
            trading
              ? tx('{0}数量', label)
              : opening
                ? tx('期初数量')
                : reward
                  ? tx('奖励数量')
                  : tx('转账数量')
          }
        >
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
  return (
    <Dialog
      title={
        remove
          ? tx('删除投资记录？')
          : row
            ? tx('编辑投资记录')
            : initial
              ? tx('补记期初持仓')
              : tx('新增投资记录')
      }
      desc={section.name}
      close={close}
    >
      <form className="stack compact cryptoEditor" onSubmit={save}>
        {remove && row ? (
          <>
            <div className="cryptoReview">
              <small>
                {state.bookNames[row.book]} · {row.on} · {row.path || tx('未填路径')}
              </small>
              <strong>{tradeLabel(row)}</strong>
            </div>
            <Note warn>
              {tx('删除后将重算后续持仓、成本和盈亏。账户余额和月报保持不变。')}
              {!state.demo && tx('删除前会自动备份。')}
            </Note>
          </>
        ) : (
          <>
            <div className="cryptoType">
              <strong>{tx(tradeKinds[form.kind])}</strong>
              <button
                type="button"
                className="link"
                aria-expanded={choosing}
                onClick={() => choose(!choosing)}
              >
                {tx('更多交易类型')} <ChevronDown size={15} />
              </button>
            </div>
            {choosing && (
              <div className="cryptoKinds" role="group" aria-label={tx('交易类型')}>
                {(Object.keys(tradeKinds) as Trade['kind'][])
                  .filter((kind) => kind !== form.kind)
                  .map((kind) => (
                    <button
                      type="button"
                      className="btn"
                      key={kind}
                      onClick={() => {
                        patch({
                          kind,
                          sell: 'USD',
                          sold: '',
                          buy: tokens.includes(form.buy) ? form.buy : 'BTC',
                          bought: '',
                          fee: '',
                          feeUnit: '',
                          usd: '',
                          refresh: false,
                        })
                        choose(false)
                      }}
                    >
                      {tx(tradeKinds[kind])}
                    </button>
                  ))}
              </div>
            )}
            {row && portfolios.length > 1 && (
              <>
                <Field label={tx('所属专项')}>
                  <Select
                    name={tx('所属专项')}
                    values={Object.fromEntries(portfolios.map((s) => [s.id, s.name]))}
                    value={form.targetSection}
                    onChange={(targetSection) => patch({ targetSection })}
                  />
                </Field>
                {moving && (
                  <Note warn>
                    {tx('保存后，此记录将从「')}
                    {section.name}
                    {tx('」移到所选专项，两边都会重新计算。自定义代币需在目标专项中添加。')}
                  </Note>
                )}
              </>
            )}
            {tips[form.kind] && <Note>{tx(tips[form.kind]!)}</Note>}
            <div className="formGrid">
              <Field label={tx('所属账本')}>
                <Select
                  name={tx('所属账本')}
                  value={form.book}
                  values={!row && scope === 'family' ? memberOptions(state) : owners}
                  onChange={(book) => patch({ book })}
                />
              </Field>
              <Field label={tx('日期')}>
                <input
                  type="date"
                  required
                  max={today}
                  value={form.on}
                  onChange={(e) => patch({ on: e.target.value })}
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
            {needsValue && (
              <Field label={opening ? tx('美元期初成本') : tx('美元总额')}>
                <input
                  inputMode="decimal"
                  value={form.usd}
                  placeholder={opening ? tx('未知留空，零成本填 0') : tx('不含手续费，留空自动折算')}
                  onChange={(e) => patch({ usd: e.target.value })}
                />
              </Field>
            )}
            {row?.values.USD && needsValue && !form.usd && !row.usd && (
              <div className="cryptoReview">
                <small>
                  {tx('原折算')}　{tradeDollars(row.values.USD)} · {notice(row.values.USD.source)}
                </small>
                {!row.values.USD.estimated && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.refresh}
                      onChange={(e) => patch({ refresh: e.target.checked })}
                    />
                    {tx('按成交日行情重新折算')}
                  </label>
                )}
              </div>
            )}
            <details className="cryptoDetails cryptoExtras" ref={extras}>
              <summary>
                <b>{tx('补充')}</b>
                <small>
                  {!reward && !opening && tx('手续费 · ')}
                  {tx('路径 · 备注')}
                </small>
                <ChevronDown size={15} />
              </summary>
              <div className="stack compact">
                {!reward && !opening && (
                  <div className="formGrid">
                    <Field label={tx('手续费')}>
                      <input
                        inputMode="decimal"
                        placeholder="0"
                        value={form.fee}
                        onChange={(e) =>
                          patch({
                            fee: e.target.value,
                            feeUnit: invalidFeeUnit && !e.target.value.trim() ? '' : form.feeUnit,
                          })
                        }
                      />
                    </Field>
                    <Field label={tx('手续费币种')}>
                      <Select
                        name={tx('手续费币种')}
                        value={feeUnit}
                        values={invalidFeeUnit ? [feeUnit, ...feeUnits] : feeUnits}
                        onChange={(feeUnit) => patch({ feeUnit })}
                      />
                    </Field>
                  </div>
                )}
                {invalidFeeUnit && (
                  <Note warn>{tx('交易币种已改变，请重选手续费币种或清空原有手续费。')}</Note>
                )}
                <Field label={tx('路径')} wide>
                  <input
                    maxLength={120}
                    placeholder={transfer ? tx('钱包 A → 钱包 B') : tx('交易所或钱包，选填')}
                    value={form.path}
                    onChange={(e) => patch({ path: e.target.value })}
                  />
                </Field>
                <Field label={tx('备注')}>
                  <input
                    maxLength={600}
                    value={form.note}
                    placeholder={tx('可记录成交依据')}
                    onChange={(e) => patch({ note: e.target.value })}
                  />
                </Field>
              </div>
            </details>
            {form.book !== owner && (
              <Note warn>
                {tx('保存后这笔交易将归入「')}
                {owners[form.book]}
                {tx('」，请核对两个账本的持仓。')}
              </Note>
            )}
          </>
        )}
        <Actions
          label={remove ? tx('确认删除') : row ? tx('保存修改') : tx('保存记录')}
          cancel={close}
          disabled={stale || task.pending || (!remove && invalidFeeUnit)}
        >
          {(task.error || stale) && (
            <div className="cryptoFeedback">
              {stale ? <Note warn>{tx('账本已更新，请重新打开交易记录后再操作。')}</Note> : task.alert}
              {!stale && !remove && /相同交易|identical trade/i.test(task.error) && (
                <label className="check">
                  <input type="checkbox" checked={duplicate} onChange={(e) => allow(e.target.checked)} />
                  {tx('已核对重复提示，确为另一笔成交')}
                </label>
              )}
            </div>
          )}
        </Actions>
      </form>
    </Dialog>
  )
}
