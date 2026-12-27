import { tx } from './i18n'
// The window sees a readiness signal and returns only the outcome for a local blob.
// The browser path needs no bridge and keeps its own download manager.
type DesktopPort = {
  postMessage: (signal: 'ready' | 'language:zh' | 'language:en') => void
  addEventListener: (type: 'message', handler: (e: MessageEvent) => void) => void
  removeEventListener: (type: 'message', handler: (e: MessageEvent) => void) => void
}
type DesktopWindow = Window & { chrome?: { webview?: DesktopPort } }
export const desktop = navigator.userAgent.includes('WorthlineDesktop/1')
  ? (window as DesktopWindow).chrome?.webview
  : undefined

export function saveDownload(link: HTMLAnchorElement) {
  const port = desktop
  const href = link.href
  if (!port) {
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 20000)
    return Promise.resolve(true)
  }
  return new Promise<boolean>((resolve, reject) => {
    const finish = (status: string) => {
      port.removeEventListener('message', receive)
      window.clearTimeout(timeout)
      URL.revokeObjectURL(href)
      if (status === 'saved' || status === 'cancelled') resolve(status === 'saved')
      else
        reject(
          Error(
            status === 'timeout'
              ? tx('未收到保存结果，请检查目标文件夹。')
              : tx('文件未保存，请检查文件名和保存位置。'),
          ),
        )
    }
    const receive = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return
      const [status, url, extra] = e.data.split('|')
      if (url === href && extra === undefined) finish(status)
    }
    const timeout = window.setTimeout(() => finish('timeout'), 300000)
    port.addEventListener('message', receive)
    link.click()
  })
}
