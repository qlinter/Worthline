// A single pending local request represents this browser. It carries neither
// login data nor user activity, so an idle open window can still auto-lock.
export function watchLauncher() {
  let connection: AbortController | undefined
  function connect() {
    if (connection) return
    connection = new AbortController()
    const { signal } = connection
    async function watch() {
      while (!signal.aborted) {
        try {
          const res = await fetch('/api/window', {
            signal,
            headers: { 'X-Worthline': 'local' },
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
          })
          if (res.ok || res.status === 404) return
        } catch {
          if (signal.aborted) return
        }
        await new Promise((resolve) => window.setTimeout(resolve, 350))
      }
    }
    // Web Locks automatically hand over to the next open tab. Sharing avoids
    // exhausting the browser's per-origin HTTP connection limit.
    if (navigator.locks) {
      void navigator.locks.request('worthline-window', { signal }, watch).catch(() => {
        if (!signal.aborted) void watch()
      })
    } else void watch()
  }
  function disconnect() {
    connection?.abort()
    connection = undefined
  }
  window.addEventListener('pagehide', disconnect)
  window.addEventListener('pageshow', connect)
  connect()
  return () => {
    window.removeEventListener('pagehide', disconnect)
    window.removeEventListener('pageshow', connect)
    disconnect()
  }
}
