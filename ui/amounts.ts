// Add decimal strings before rounding group subtotals, including small crypto balances.
export function sumValues(values: string[]) {
  const scale = values.reduce((n, s) => Math.max(n, s.split('.')[1]?.length || 0), 0)
  const sum = values.reduce((n, v) => {
    const [a, b = ''] = v.split('.')
    return n + BigInt(a + b.padEnd(scale, '0'))
  }, 0n)
  if (!scale) return String(sum)
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, '0')
  return (sum < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale)
}
