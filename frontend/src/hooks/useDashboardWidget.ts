import { useEffect, useState } from 'react'

/**
 * A widget may resolve independently of its siblings. An old result is hidden
 * during render, before React runs cleanup, even if the network ignored abort.
 * Undefined means disabled/loading and null means the user can retry.
 */
export function useDashboardWidget<T>(
  sessionId: string | null,
  key: string,
  load: (sessionId: string, signal: AbortSignal) => Promise<T>,
) {
  const [result, setResult] = useState<{ sessionId: string, key: string, data: T | null }>()
  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    const publish = (data: T | null) => {
      if (!controller.signal.aborted) setResult({ sessionId, key, data })
    }
    load(sessionId, controller.signal).then(publish, () => publish(null))
    return () => controller.abort()
  }, [sessionId, key, load])
  return result?.sessionId === sessionId && result.key === key ? result.data : undefined
}
