import { isEnglish, locale } from './i18n'

type Amount = number | string | null | undefined
const symbols = { CNY: '¥', USD: '$' }
type Currency = keyof typeof symbols
const printers = new Map<string, Intl.NumberFormat>()

// Pass decimal strings straight to Intl. Converting to a float first can change cents above 2^53.
function fixed(n: Amount, digits: number, signed: boolean, prefix = '', suffix = '') {
  if (typeof n === 'string') n = n.trim()
  if (n == null || n === '' || !Number.isFinite(Number(n))) return '—'
  const id = locale() + digits
  let printer = printers.get(id)
  if (!printer) {
    printer = new Intl.NumberFormat(locale(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
    printers.set(id, printer)
  }
  const magnitude = typeof n === 'number' ? Math.abs(n) : n.replace(/^[+-]/, '')
  const value = printer.format(magnitude as number)
  const sign = !/[1-9]/.test(value) ? '' : Number(n) < 0 ? '−' : signed ? '+' : ''
  return sign + prefix + value + suffix
}

export const money = (n: Amount, base: Currency, signed = false) => fixed(n, 2, signed, symbols[base])
export const dollars = (n: Amount, signed = false) => money(n, 'USD', signed)
export const cash = (n: Amount, signed = false) => money(n, 'CNY', signed)
export const percentText = (n: Amount, signed = false) => fixed(n, 2, signed, '', '%')

const decimals = (s: string) => s.split('.')[1]?.length ?? 0
export const hasSubcent = (value?: string | null) => !!value && decimals(value) > 2

// Quantities and original records must keep every decimal, including tiny token balances.
export function qty(n: Amount, minDecimals = 0) {
  if (n == null || n === '') return '—'
  const raw = String(n).trim()
  // JS can switch a computed price or an axis label to exponential notation.
  const [mantissa, exponent = '0'] = raw.split(/[eE]/)
  const digits = Math.max(minDecimals, decimals(mantissa) - Number(exponent))
  // Intl supports up to 100 decimal places. Keep any longer original intact.
  return digits > 100 ? raw : fixed(raw, digits, false)
}

// Shares and thresholds are entered by the user. Keep finer precision than a computed ratio.
export function storedPercent(value: string) {
  const text = qty(value, 2)
  return text === '—' ? text : text + '%'
}

export function unitPrice(value: string | null | undefined, base?: Currency) {
  if (!value) return '—'
  const symbol = base ? symbols[base] : ''
  if (+value > 0 && +value < 0.000001) return symbol + qty(value)
  return fixed(value, Math.max(2, Math.min(decimals(value), 6)), false, symbol)
}

export function axisAmount(value: number) {
  if (isEnglish()) {
    for (const [scale, suffix] of [
      [1e12, 'T'],
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'K'],
    ] as const) {
      if (Math.abs(value) >= scale) return qty(+(value / scale).toFixed(2)) + suffix
    }
    return qty(value)
  }
  return Math.abs(value) >= 10000 ? qty(+(value / 10000).toFixed(2)) + '万' : qty(value)
}

// Add decimal strings before rounding group subtotals, including small crypto balances.
export function sumValues(values: string[]) {
  const scale = values.reduce((n, s) => Math.max(n, decimals(s)), 0)
  const sum = values.reduce((n, v) => {
    const [a, b = ''] = v.split('.')
    return n + BigInt(a + b.padEnd(scale, '0'))
  }, 0n)
  if (!scale) return String(sum)
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, '0')
  return (sum < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale)
}
