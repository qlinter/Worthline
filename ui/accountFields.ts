import type { OptionMap, Position, State } from './types'
import { isCoin } from './shared'

// Stored purpose IDs stay stable when a user renames either a book or an option.
export const allocationPurpose = '教育基金'

export function memberOptions({ members, owners }: State) {
  return Object.fromEntries(members.map((id) => [id, owners[id]]))
}

export function defaultOwner({ current, members, owners }: State) {
  return current.scope === 'family' ? members[0] || Object.keys(owners)[0] : current.scope
}

export function categoryKey(row: Pick<Position, 'category' | 'categoryKey'>) {
  return row.categoryKey || row.category
}

export function linkedSpecials(state: State, key: string, holding?: { id?: string; unit: string }) {
  return state.specialLinks.filter((section) =>
    section.kind === 'crypto'
      ? holding &&
        isCoin(state, holding.unit) &&
        (section.reconcile === 'all' || section.accounts?.includes(holding.id || ''))
      : section.categories.includes(key),
  )
}

export function optionLabels(options: OptionMap, allow?: (base: string) => boolean) {
  return Object.fromEntries(
    Object.entries(options)
      .filter(([, item]) => !allow || allow(item.base))
      .map(([key, item]) => [key, item.name]),
  )
}

export function preferredOption(options: OptionMap, base: string) {
  if (options[base]) return base
  return Object.keys(options).find((id) => options[id].base === base)
}

// Both the account editor and import preview must preserve allocations when only the label changes.
export function purposeFields(
  current: { book: string; use: string; share?: string },
  id: string,
  base: string,
) {
  let share = current.share ?? '0'
  if (current.use !== base) {
    if (base === allocationPurpose && current.book !== 'edu') share = '100'
    else if (current.use === allocationPurpose) share = '0'
  }
  return { use: base, useKey: id === base ? '' : id, share }
}
