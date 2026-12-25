import { useEffect, useState } from 'react'
import { api, errorText } from './api'

import type { State } from './types'

export function valuationRevision(state: State) {
  return [state.rev, state.market.revision, state.today].join(':')
}

type Result<T> = { path: string; data?: T; error?: string }

// A new path must not display the previous account or report. Refreshing the
// same path keeps mounted forms (and their unsaved edits) until the reply.
export function useResource<T>(path: string | null, revision?: number | string) {
  const [result, setResult] = useState<Result<T>>()
  useEffect(() => {
    if (!path) return
    let active = true
    api<T>(path)
      .then((data) => {
        if (active) setResult({ path, data })
      })
      .catch((e) => {
        if (active) setResult({ path, error: errorText(e) })
      })
    return () => {
      active = false
    }
  }, [path, revision])
  return result?.path === path ? result : { data: undefined, error: undefined }
}
