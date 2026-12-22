import type { Data } from './types'

const key = 'worthline.session'
export const sessionToken = () => sessionStorage.getItem(key) || ''
export function remember(token: string) {
  if (token) sessionStorage.setItem(key, token)
  else sessionStorage.removeItem(key)
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
async function call(path: string, data?: Data | Blob, signal?: AbortSignal) {
  const headers: Record<string, string> = { 'X-Worthline': 'local' }
  const session = sessionToken()
  if (session) headers.Authorization = 'Bearer ' + session
  const raw = data instanceof Blob
  if (data !== undefined) headers['Content-Type'] = raw ? 'application/octet-stream' : 'application/json'
  let res: Response
  try {
    res = await fetch('/api/' + path, {
      headers,
      signal,
      method: data !== undefined ? 'POST' : 'GET',
      body: raw ? data : data !== undefined ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new ApiError('无法连接本机服务，请确认 Worthline 正在运行', 0)
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    if (res.status === 401 && session === sessionToken()) window.dispatchEvent(new Event('vaultlocked'))
    throw new ApiError(detail.error || '操作失败，请检查数据后重试', res.status)
  }
  return res
}
export async function api<T = unknown>(path: string, data?: Data | Blob, signal?: AbortSignal): Promise<T> {
  return (await call(path, data, signal)).json()
}
export async function download(path: string, data?: Data) {
  const r = await call(path, data)
  const file = r.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'Worthline'
  const href = URL.createObjectURL(await r.blob())
  const a = document.createElement('a')
  a.href = href
  a.download = file
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 20000)
}
export function errorText(x: unknown) {
  return x instanceof Error ? x.message : '操作失败，请重试'
}
