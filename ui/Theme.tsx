import { tx } from './i18n'
import { preferenceEvents, readPreference, savePreference } from './preferences'
import { useLayoutEffect, useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

const modes = { system: '跟随系统', light: '浅色', dark: '深色' }
type Mode = keyof typeof modes
const baseKey = 'worthline.theme'
let key = ''
const media = window.matchMedia('(prefers-color-scheme: dark)')
const { subscribe, notify } = preferenceEvents()
let mode: Mode = 'system'
const normalize = (value: string | null): Mode => (value === 'light' || value === 'dark' ? value : 'system')
export function useProfileTheme(profile?: string, demo = false) {
  useLayoutEffect(() => {
    key = profile ? baseKey + '.' + profile : demo ? baseKey : ''
    mode = normalize(key ? readPreference(key) : null)
    paint()
  }, [profile, demo])
}

function paint() {
  const dark = mode === 'dark' || (mode === 'system' && media.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#090f1c' : '#f3f6fb')
  notify()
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
    <label className="themePicker" title={tx('配色 · {0}', tx(modes[value]))}>
      <Icon size={17} aria-hidden="true" />
      <span>{tx('配色')}</span>
      <span className="themeValue">{tx(modes[value])}</span>
      <select
        aria-label={tx('配色')}
        value={value}
        onChange={(e) => {
          mode = normalize(e.target.value)
          if (key) savePreference(key, mode)
          paint()
        }}
      >
        {Object.entries(modes).map(([k, v]) => (
          <option key={k} value={k}>
            {tx(v)}
          </option>
        ))}
      </select>
    </label>
  )
}
