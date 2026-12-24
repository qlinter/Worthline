import { useId, useState } from 'react'
import { Check, KeyRound, ShieldCheck } from 'lucide-react'
import { api } from './api'
import { Actions, Dialog, Field, Note, Select, useBook, useTask } from './shared'

export const providers = { openai: 'OpenAI', deepseek: 'DeepSeek', custom: '自定义' }
export type Provider = keyof typeof providers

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

export function ServiceDialog({
  settings,
  initial,
  close,
  saved,
}: {
  settings: Settings
  initial: Provider
  close: () => void
  saved: (value: Settings) => void
}) {
  const [provider, select] = useState(initial)
  const { state } = useBook()
  const task = useTask()
  const dismiss = () => {
    if (!task.pending) close()
  }
  return (
    <Dialog title="AI 服务设置" close={dismiss}>
      <div className="aiChooser" role="group" aria-label="选择服务">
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
            {providers[id]}
            {settings.providers[id].ready && <Check size={14} aria-hidden />}
          </button>
        ))}
      </div>
      <ProviderForm
        key={provider}
        item={settings.providers[provider]}
        provider={provider}
        demo={state.demo}
        reset={settings.reset}
        task={task}
        close={dismiss}
        save={async (data) => {
          const response = await api<Settings>('ai/settings', {
            ...data,
            provider,
            version: settings.version,
          })
          saved(response)
        }}
      />
    </Dialog>
  )
}

// Changing provider unmounts this form, including any unsaved credential.
function ProviderForm({
  item,
  provider,
  demo,
  reset,
  task,
  close,
  save,
}: {
  item: Service
  provider: Provider
  demo: boolean
  reset: boolean
  task: ReturnType<typeof useTask>
  close: () => void
  save: (value: Record<string, unknown>) => Promise<void>
}) {
  const [url, setUrl] = useState(item.url)
  const [model, setModel] = useState(item.model)
  const [protocol, change] = useState<string>(item.protocol)
  const [secret, setSecret] = useState('')
  const [clear, setClear] = useState(false)
  const [accepted, confirmReset] = useState(false)
  const custom = provider === 'custom'
  const id = useId()
  const changedUrl = custom && item.keySet && url.trim().replace(/\/+$/, '') !== item.url
  const disabled = demo || task.pending
  return (
    <form
      className="aiConfig"
      autoComplete="off"
      onSubmit={task.submit(async () => {
        if (disabled) return
        await save({ url, protocol, model, key: secret, clear, reset: accepted })
        setSecret('')
      })}
    >
      <div className="stack compact">
        {demo && <Note>演示账本只展示配置方式。请登录正式用户后设置服务。</Note>}
        {custom ? (
          <>
            <Field label="服务地址">
              <input
                type="url"
                autoComplete="off"
                required
                spellCheck={false}
                disabled={disabled}
                maxLength={512}
                value={url}
                placeholder="https://example.com/v1"
                onChange={(e) => setUrl(e.target.value)}
              />
            </Field>
            <small>
              填写兼容接口的基础地址或完整地址。远程服务用 HTTPS，本机可用
              http://127.0.0.1:11434/v1。请勿在地址中放密钥。
            </small>
            <Field label="接口格式">
              <Select
                name="接口格式"
                value={protocol}
                values={protocols}
                disabled={disabled}
                onChange={change}
              />
            </Field>
          </>
        ) : (
          <div className="aiNative">
            <ShieldCheck size={18} aria-hidden />
            <div>
              <strong>
                {providers[provider]} · {protocols[protocol as Service['protocol']]}
              </strong>
              <small>{url}</small>
            </div>
          </div>
        )}
        <div className="field">
          <span className="optionFieldHead">
            <label htmlFor={id + '-model'}>模型 ID</label>
            {item.defaultModel && model !== item.defaultModel && (
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => setModel(item.defaultModel)}
              >
                恢复默认模型
              </button>
            )}
          </span>
          <input
            id={id + '-model'}
            required
            value={model}
            maxLength={128}
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
            placeholder="填写服务提供方的模型 ID"
            onChange={(e) => setModel(e.target.value)}
          />
        </div>
        <div className="field">
          <span className="optionFieldHead">
            <label htmlFor={id}>API 密钥</label>
            {item.keySet && <small>{clear ? '保存后将清除' : '已保存'}</small>}
          </span>
          <input
            id={id}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            disabled={disabled || clear}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={
              clear
                ? '已选择清除'
                : changedUrl
                  ? '新地址请重新输入'
                  : item.keySet
                    ? '留空保留原密钥'
                    : custom
                      ? '仅本机服务可留空'
                      : '粘贴 ' + providers[provider] + ' 的 API 密钥'
            }
          />
          {item.keySet && (
            <label className="check">
              <input
                type="checkbox"
                checked={clear}
                disabled={disabled}
                onChange={(e) => {
                  setClear(e.target.checked)
                  setSecret('')
                }}
              />
              清除已保存的密钥
            </label>
          )}
        </div>
        {changedUrl && <Note warn>地址已改变，请重新填写或清除密钥。原密钥不会转交给新地址。</Note>}
        {reset && (
          <label className="check">
            <input
              type="checkbox"
              disabled={disabled}
              checked={accepted}
              onChange={(e) => confirmReset(e.target.checked)}
            />
            原配置无法读取，我同意重置本用户的所有 AI 服务设置。
          </label>
        )}
        <div className="aiHint">
          <KeyRound size={15} aria-hidden />
          <span>配置只为当前用户在本机加密保存，不含在账本备份中。保存不会发起请求。</span>
        </div>
        {task.alert}
      </div>
      <Actions
        label="保存并使用"
        cancel={close}
        disabled={
          disabled ||
          !model.trim() ||
          !url.trim() ||
          (reset && !accepted) ||
          (changedUrl && !secret.trim() && !clear)
        }
      />
    </form>
  )
}
