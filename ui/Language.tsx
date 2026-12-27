import { Languages } from 'lucide-react'
import { isEnglish, language, setLanguage, tx } from './i18n'

export function LanguagePicker({ login = false }: { login?: boolean }) {
  const value = language()
  if (login)
    return (
      <div role="group" className="loginLanguage" aria-label={tx('语言')}>
        <button
          type="button"
          lang="zh-CN"
          aria-label="简体中文"
          aria-pressed={value === 'zh'}
          onClick={() => setLanguage('zh')}
        >
          中文
        </button>
        <button
          type="button"
          lang="en"
          aria-label="English"
          aria-pressed={value === 'en'}
          onClick={() => setLanguage('en')}
        >
          EN
        </button>
      </div>
    )
  return (
    <label className="themePicker languagePicker" title={tx('语言')}>
      <Languages size={17} aria-hidden />
      <span>{tx('语言')}</span>
      <span className="themeValue">{isEnglish() ? 'English' : '简体中文'}</span>
      <select
        aria-label={tx('语言')}
        value={value}
        onChange={(e) => setLanguage(e.target.value === 'en' ? 'en' : 'zh')}
      >
        <option value="zh" lang="zh-CN">
          简体中文
        </option>
        <option value="en" lang="en">
          English
        </option>
      </select>
    </label>
  )
}
