import { useLayoutEffect, useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

const modes = { system: '跟随系统', light: '浅色', dark: '深色' }
type Mode = keyof typeof modes
const baseKey = 'worthline.theme'
let key = ''
const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let mode: Mode = 'system'
const normalize = (value: string | null): Mode => (value === 'light' || value === 'dark' ? value : 'system')
export function useProfileTheme(profile?: string, demo = false) {
  useLayoutEffect(() => {
    key = profile ? baseKey + '.' + profile : demo ? baseKey : ''
    mode = 'system'
    try {
      if (key) mode = normalize(localStorage.getItem(key))
    } catch {
      // Storage may be disabled. The active tab can still change its appearance.
    }
    paint()
  }, [profile, demo])
}

function paint() {
  const dark = mode === 'dark' || (mode === 'system' && media.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#090f1c' : '#f3f6fb')
  listeners.forEach((fn) => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
paint()
media.addEventListener('change', paint)
window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) {
    mode = normalize(event.newValue)
    paint()
  }
})
export function useDark() {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === 'dark')
}
export function ThemePicker() {
  const value = useSyncExternalStore(subscribe, () => mode)
  const Icon = value === 'system' ? Monitor : value === 'light' ? Sun : Moon
  return (
    <label className="themePicker" title={'配色 · ' + modes[value]}>
      <Icon size={17} aria-hidden="true" />
      <span>配色</span>
      <span className="themeValue">{modes[value]}</span>
      <select
        aria-label="配色"
        value={value}
        onChange={(e) => {
          mode = normalize(e.target.value)
          try {
            localStorage.setItem(key, mode)
          } catch {
            /* Tab only. */
          }
          paint()
        }}
      >
        {Object.entries(modes).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
}
