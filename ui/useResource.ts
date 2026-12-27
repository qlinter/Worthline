import { useEffect, useState } from 'react'
import { api, errorText } from './api'
import type { Data, State } from './types'

export function valuationRevision(state: State) {
  return [state.rev, state.market.revision, state.today].join(':')
}

type Revision = number | string
type Result<T> = { path: string; body?: string; revision?: Revision; data?: T; error?: string }

// GET refreshes preserve mounted forms on the same path. A derived result must
// match the exact inputs and quote revision, even while a new request is pending.
function useRead<T>(path: string | null, revision?: Revision, body?: string, delay = 0) {
  const [result, set] = useState<Result<T>>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const { signal } = controller
    const load = () => {
      api<T>(path, body, signal)
        .then((data) => {
          if (!signal.aborted) set({ path, body, revision, data })
        })
        .catch((e) => {
          if (!signal.aborted) set({ path, body, revision, error: errorText(e) })
        })
    }
    const timer = delay ? setTimeout(load, delay) : undefined
    if (!delay) load()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [path, revision, body, delay])
  if (result?.path === path && result.body === body && (!body || result.revision === revision)) return result
  return { data: undefined, error: undefined }
}

export function useResource<T>(path: string | null, revision?: Revision) {
  return useRead<T>(path, revision)
}

export function usePreview<T>(path: string, data: Data | null, delay = 0, revision?: Revision) {
  return useRead<T>(data ? path : null, revision, data ? JSON.stringify(data) : undefined, delay)
}
