import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { Actions, Dialog, Field, Note, Select, crypto, useBook, useTask, useWindowGuard } from './shared'
import { tradeDollars, tradeKinds, tradeLabel, type Journal, type Trade } from './crypto'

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
  journal: Journal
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
    sell: row?.sell || 'USD',
    sold: row?.sold || '',
    buy: initial?.unit ?? row?.buy ?? 'BTC',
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
  const stale = state.rev !== journal.rev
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
    if ((invalidFeeUnit || task.error.includes('手续费')) && extras.current) extras.current.open = true
  }, [invalidFeeUnit, task.error])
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
            onChange={(v) => patch({ [key]: v, feeUnit: form.fee.trim() ? feeUnit : '', usd: '' })}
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
            <div className="cryptoType">
              <strong>{tradeKinds[form.kind]}</strong>
              <button
                type="button"
                className="link"
                aria-expanded={choosing}
                onClick={() => choose(!choosing)}
              >
                更多交易类型 <ChevronDown size={15} />
              </button>
            </div>
            {choosing && (
              <div className="cryptoKinds" role="group" aria-label="交易类型">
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
                      {tradeKinds[kind]}
                    </button>
                  ))}
              </div>
            )}
            {row && portfolios.length > 1 && (
              <>
                <Field label="所属专项">
                  <Select
                    name="所属专项"
                    values={Object.fromEntries(portfolios.map((s) => [s.id, s.name]))}
                    value={form.targetSection}
                    onChange={(targetSection) => patch({ targetSection })}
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
                  onChange={(book) => patch({ book })}
                />
              </Field>
              <Field label="日期">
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
              <Field label={opening ? '美元期初成本' : '美元总额'}>
                <input
                  inputMode="decimal"
                  value={form.usd}
                  placeholder={opening ? '未知留空，零成本填 0' : '不含手续费，留空自动折算'}
                  onChange={(e) => patch({ usd: e.target.value })}
                />
              </Field>
            )}
            {row?.values.USD && needsValue && !form.usd && !row.usd && (
              <div className="cryptoReview">
                <small>
                  原折算　{tradeDollars(row.values.USD)} · {row.values.USD.source}
                </small>
                {!row.values.USD.estimated && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.refresh}
                      onChange={(e) => patch({ refresh: e.target.checked })}
                    />
                    按成交日行情重新折算
                  </label>
                )}
              </div>
            )}
            <details className="cryptoDetails cryptoExtras" ref={extras}>
              <summary>
                <b>补充</b>
                <small>{!reward && !opening && '手续费 · '}路径 · 备注</small>
                <ChevronDown size={15} />
              </summary>
              <div className="stack compact">
                {!reward && !opening && (
                  <div className="formGrid">
                    <Field label="手续费">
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
                    <Field label="手续费币种">
                      <Select
                        name="手续费币种"
                        value={feeUnit}
                        values={invalidFeeUnit ? [feeUnit, ...feeUnits] : feeUnits}
                        onChange={(feeUnit) => patch({ feeUnit })}
                      />
                    </Field>
                  </div>
                )}
                {invalidFeeUnit && <Note warn>交易币种已改变，请重选手续费币种或清空原有手续费。</Note>}
                <Field label="路径" wide>
                  <input
                    maxLength={120}
                    placeholder={transfer ? '钱包 A → 钱包 B' : '交易所或钱包，选填'}
                    value={form.path}
                    onChange={(e) => patch({ path: e.target.value })}
                  />
                </Field>
                <Field label="备注">
                  <input
                    maxLength={600}
                    value={form.note}
                    placeholder="可记录成交依据"
                    onChange={(e) => patch({ note: e.target.value })}
                  />
                </Field>
              </div>
            </details>
            {form.book !== owner && (
              <Note warn>保存后这笔交易将归入「{owners[form.book]}」，请核对两个账本的持仓。</Note>
            )}
          </>
        )}
        <Actions
          label={remove ? '确认删除' : row ? '保存修改' : '保存记录'}
          cancel={close}
          disabled={stale || task.pending || (!remove && invalidFeeUnit)}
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
