import { tx } from './i18n'
// An entry method maps to an existing category base. It is never a third saved choice.
type Method = {
  question: string
  amount: string
  detail: string
}

export const methods: Record<string, Method> = {
  活期: {
    question: '随时可用的余额',
    amount: '账户余额',
    detail: '按原币填全额。可自由支配且未划拨的部分计入自由现金。',
  },
  定存: {
    question: '定期存款余额',
    amount: '存款余额',
    detail: '同时记录到期日。未设置到期续存时，按到期日判断何时可用。',
  },
  理财: {
    question: '需要赎回的余额',
    amount: '持有余额',
    detail: '可补充快速赎回天数。确认 0 天表示当日可用，留空表示未确认。',
  },
  应收: {
    question: '预计收回的金额',
    amount: '待收金额',
    detail: '可填写到期日。确认能在到期日收回的款项才计入可用资金预测。',
  },
  证券基金: {
    question: '证券或基金的总市值',
    amount: '账户总市值',
    detail: '按账户总市值记入资产。按持有价值计价且资金自由时，归入「需出售或赎回」。',
  },
  crypto: {
    question: '代币持有数量或总估值',
    amount: '账户总估值',
    detail: '选代币时填数量，选货币时填总估值。可记录钱包和网络，避免把总值与明细重复算入。',
  },
  门店权益: {
    question: '持有的权益估值',
    amount: '持有权益估值',
    detail: '只填自己持有份额的价值。需要登记投入与回收时，再关联相应专项。',
  },
  球星卡: {
    question: '收藏品估值',
    amount: '收藏品估值',
    detail: '按当前估值计入资产。要记录预算与消费，可另行关联预算专项。',
  },
  其他资产: {
    question: '其他资产的当前价值',
    amount: '当前价值',
    detail: '按原币填写持有价值。适合不需要额外字段的资产。',
  },
  借款: {
    question: '尚未偿还的金额',
    amount: '待还金额',
    detail: '用正数填写待还金额。系统将其计入负债，计算净资产时扣除。',
  },
}

export const methodGroups = {
  余额和往来: ['活期', '定存', '理财', '应收'],
  持仓和估值: ['证券基金', 'crypto', '门店权益', '球星卡', '其他资产'],
  负债: ['借款'],
}

// Cash and current accounts share the first method. All three debt bases share the last one.
export function entryMethod(base: string, defaultRule: string) {
  const method = methods[defaultRule === '其他资产' ? base : defaultRule]
  return method && { question: tx(method.question), amount: tx(method.amount), detail: tx(method.detail) }
}
