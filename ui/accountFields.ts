import { scopes } from './shared'
import type { OptionMap } from './types'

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
    if (base === scopes.edu && current.book === 'main') share = '100'
    else if (current.use === scopes.edu) share = '0'
  }
  return { use: base, useKey: id === base ? '' : id, share }
}
