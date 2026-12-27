import { tx } from './i18n'
import { useId, useState } from 'react'
import { Check, CircleCheck, ListFilter, LoaderCircle, PlugZap, ShieldCheck } from 'lucide-react'
import { api } from './api'
import { Dialog, Field, Note, Select, useBook, useTask } from './shared'

export const providers = { openai: 'OpenAI', deepseek: 'DeepSeek', custom: '自定义' }
type Provider = keyof typeof providers
type Service = {
  url: string
  protocol: 'responses' | 'chat'
  model: string
  defaultModel: string
  keySet: boolean
  ready: boolean
}
export type Settings = {
  version: string
  active: Provider
  reset: boolean
  providers: Record<Provider, Service>
}
const protocols = { chat: 'Chat Completions', responses: 'Responses' }
type Props = { settings: Settings; close: () => void; saved: (value: Settings) => void }

export function ServiceDialog({ settings, close, saved }: Props) {
  const [provider, select] = useState(settings.active)
  const task = useTask()
  const dismiss = () => {
    if (!task.pending) close()
  }
  return (
    <Dialog title={tx('AI 设置')} close={dismiss}>
      <div className="aiChooser" role="group" aria-label={tx('选择服务')}>
        {(Object.keys(providers) as Provider[]).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={provider === id}
            disabled={task.pending}
            onClick={() => {
              task.fail('')
              select(id)
            }}
          >
            {tx(providers[id])}
            {settings.providers[id].ready && <Check size={14} aria-hidden />}
          </button>
        ))}
      </div>
      <ProviderForm
        key={provider}
        settings={settings}
        provider={provider}
        task={task}
        close={dismiss}
        saved={saved}
      />
    </Dialog>
  )
}

// Switching providers drops unsaved credentials, model lists and test results together.
function ProviderForm({
  settings,
  provider,
  task,
  close,
  saved,
}: Props & {
  provider: Provider
  task: ReturnType<typeof useTask>
}) {
  const { state } = useBook()
  const item = settings.providers[provider]
  const [url, setUrl] = useState(item.url)
  const [protocol, change] = useState<string>(item.protocol)
  const [secret, setSecret] = useState('')
  const [clear, setClear] = useState(false)
  const [accepted, confirmReset] = useState(false)
  const [model, setModel] = useState(item.model)
  const [models, setModels] = useState<string[]>([])
  const [manual, typeManually] = useState(true)
  const selectedModel = manual || models.includes(model.trim()) ? model.trim() : ''
  const [busy, setBusy] = useState<'models' | 'test' | 'save'>()
  const [tested, setTested] = useState(false)
  const id = useId()
  const custom = provider === 'custom'
  const baseUrl = url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(responses|chat\/completions)$/, '')
  const changedUrl = custom && item.keySet && baseUrl !== item.url
  const disabled = state.demo || task.pending
  const blocked =
    disabled || !url.trim() || (settings.reset && !accepted) || (changedUrl && !secret.trim() && !clear)
  const draft = { version: settings.version, provider, url, protocol, key: secret, clear, reset: accepted }
  function invalidate(connection = true) {
    setTested(false)
    task.fail('')
    if (connection) {
      setModels([])
      typeManually(true)
    }
  }
  function chooseModel(value: string) {
    invalidate(false)
    setModel(value)
  }
  async function run(action: 'models' | 'test' | 'save') {
    if (blocked || (action !== 'models' && !selectedModel)) return
    setBusy(action)
    setTested(false)
    try {
      if (action === 'models') {
        const result = await api<{ models: string[] }>('ai/models', draft)
        setModels(result.models)
        typeManually(false)
      } else if (action === 'test') {
        await api('ai/test', { ...draft, model: selectedModel })
        setTested(true)
      } else {
        saved(await api<Settings>('ai/settings', { ...draft, model: selectedModel }))
      }
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <form className="aiConfig" autoComplete="off" onSubmit={task.submit(() => run('save'))}>
      {state.demo && <Note>{tx('演示账本仅展示设置，登录正式用户后可连接服务。')}</Note>}
      {custom ? (
        <div className="aiEndpoint">
          <Field label={tx('服务地址')}>
            <input
              type="url"
              autoComplete="off"
              required
              spellCheck={false}
              disabled={disabled}
              maxLength={512}
              value={url}
              placeholder="https://example.com/v1"
              onChange={(e) => {
                invalidate()
                if (url.trim() && secret) setSecret('')
                setUrl(e.target.value)
              }}
            />
          </Field>
          <Field label={tx('接口格式')}>
            <Select
              name={tx('接口格式')}
              value={protocol}
              values={protocols}
              disabled={disabled}
              onChange={(v) => {
                invalidate()
                change(v)
              }}
            />
          </Field>
        </div>
      ) : (
        <div className="aiNative">
          <ShieldCheck size={17} aria-hidden />
          <span>{url}</span>
          <small>{protocols[item.protocol]}</small>
        </div>
      )}
      <div className="field">
        <span className="optionFieldHead">
          <label htmlFor={id}>{tx('API 密钥')}</label>
          {item.keySet && (
            <label className="check">
              <input
                type="checkbox"
                checked={clear}
                disabled={disabled}
                onChange={(e) => {
                  invalidate()
                  setClear(e.target.checked)
                  setSecret('')
                }}
              />
              {tx('清除已保存的密钥')}
            </label>
          )}
        </span>
        <div className="aiFieldAction">
          <input
            id={id}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            disabled={disabled || clear}
            value={secret}
            onChange={(e) => {
              invalidate()
              setSecret(e.target.value)
            }}
            placeholder={
              clear
                ? tx('保存后清除')
                : changedUrl
                  ? tx('新地址请重新输入')
                  : item.keySet
                    ? tx('留空保留已保存的密钥')
                    : custom
                      ? tx('本机服务可留空')
                      : tx('{0} 密钥', tx(providers[provider]))
            }
          />
          <button
            type="button"
            className="btn"
            disabled={blocked}
            onClick={() => task.run(() => run('models'))}
          >
            {busy === 'models' ? <LoaderCircle className="spin" size={15} /> : <ListFilter size={15} />}
            {busy === 'models' ? tx('读取中') : tx('读取模型')}
          </button>
        </div>
        {changedUrl && !clear && !secret && <small>{tx('地址已改变，请重新填写或清除密钥。')}</small>}
      </div>
      <div className="field">
        <span className="optionFieldHead">
          <label htmlFor={id + '-model'}>{tx('模型 ID')}</label>
          {models.length ? (
            <button
              type="button"
              className="link"
              disabled={disabled}
              onClick={() => {
                invalidate(false)
                typeManually(!manual)
              }}
            >
              {manual ? tx('从列表选择') : tx('手动填写')}
            </button>
          ) : (
            item.defaultModel &&
            model !== item.defaultModel && (
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => chooseModel(item.defaultModel)}
              >
                {tx('恢复默认模型')}
              </button>
            )
          )}
        </span>
        <div className="aiFieldAction">
          {manual ? (
            <input
              id={id + '-model'}
              required
              value={model}
              maxLength={128}
              spellCheck={false}
              autoComplete="off"
              disabled={disabled}
              placeholder={tx('填写或读取模型 ID')}
              onChange={(e) => chooseModel(e.target.value)}
            />
          ) : (
            <select
              id={id + '-model'}
              required
              value={selectedModel}
              disabled={disabled}
              onChange={(e) => chooseModel(e.target.value)}
            >
              {!selectedModel && (
                <option value="" disabled>
                  {tx('请选择模型')}
                </option>
              )}
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn"
            disabled={blocked || !selectedModel}
            onClick={() => task.run(() => run('test'))}
          >
            {busy === 'test' ? <LoaderCircle className="spin" size={16} /> : <PlugZap size={16} />}
            {busy === 'test' ? tx('测试中') : tx('测试连接')}
          </button>
        </div>
        {tested ? (
          <span className="aiTested" role="status">
            <CircleCheck size={16} aria-hidden />
            {tx('连接成功 ·')} {selectedModel}
          </span>
        ) : models.length > 0 && !manual ? (
          <small role="status">
            {tx('已读取')} {models.length} {tx('个模型')}
            {!selectedModel && model.trim() ? tx('，当前模型不在列表中，请重新选择') : ''}
          </small>
        ) : null}
      </div>
      {settings.reset && (
        <label className="check">
          <input
            type="checkbox"
            disabled={disabled}
            checked={accepted}
            onChange={(e) => confirmReset(e.target.checked)}
          />
          {tx('原配置无法读取，我同意重置本用户的全部 AI 设置。')}
        </label>
      )}
      {task.alert}
      <div className="actions">
        <button type="button" className="btn" disabled={task.pending} onClick={close}>
          {tx('取消')}
        </button>
        <button type="submit" className="btn primary" disabled={blocked || !selectedModel}>
          {tx('保存并使用')}
        </button>
      </div>
    </form>
  )
}
