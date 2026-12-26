import type { BookNames, Report, State } from './types'

// Old snapshots predate custom names. Masked output must never reveal a user's labels.
const originalNames: BookNames = { main: '个人', edu: '教育基金', family: '合并' }
export function reportBookName(
  { scope, bookNames }: Pick<Report, 'scope' | 'bookNames'>,
  { masked = false, fallback }: { masked?: boolean; fallback?: BookNames } = {},
) {
  const name = !masked && (bookNames?.[scope] || fallback?.[scope])
  return name || originalNames[scope] || '其他账本'
}

// The server orders versions newest first. Use the same scope for charts, selectors and AI links.
export function currentReports(state: State) {
  return state.reports.filter((r) => r.scope === state.current.scope && r.current)
}

export function recentMonths(state: State, limit = 12) {
  return currentReports(state)
    .filter((r) => r.kind === 'month')
    .slice(0, limit)
}

export function reportLabel(r: Report) {
  return r.on + ' · ' + (r.kind === 'month' ? '月报' : '时点') + ' v' + r.version
}

export function reportOptions(reports: Report[]) {
  return Object.fromEntries(reports.map((r) => [r.id, reportLabel(r)]))
}

export type Point = { date: string; value: number; current?: boolean; id?: string; estimated?: boolean }
export const monthNumber = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))

export function pointsOf(state: State, months = 0, includeCurrent = false, estimates = false) {
  const v = state.current
  const map = new Map<string, Point>()
  if (estimates)
    for (const e of state.estimates) map.set(e.on, { date: e.on, value: +e.net, estimated: true })
  for (const r of currentReports(state))
    if (!map.has(r.on) || r.kind === 'month' || map.get(r.on)?.estimated)
      map.set(r.on, { date: r.on, value: +r.net, id: r.id })
  const filtered = Array.from(map.values())
    .filter((p) => !months || monthNumber(v.on) - monthNumber(p.date) < months)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (includeCurrent && !v.missing.length && !map.has(v.on))
    filtered.push({ date: v.on, value: +v.net, current: true })
  return filtered
}
