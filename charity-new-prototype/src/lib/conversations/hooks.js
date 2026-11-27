import { useCallback, useEffect, useRef, useState } from 'react'

/** Calls `fetcher` now and then every `ms`, pausing while the tab is hidden. `refresh()` fetches immediately. */
export function usePolled(fetcher, { enabled = true, ms = 4000, deps = [] } = {}) {
  const [state, setState] = useState({ data: null, error: '', loading: enabled })
  const alive = useRef(true)
  const fetchRef = useRef(fetcher)
  fetchRef.current = fetcher

  const refresh = useCallback(async () => {
    try {
      const data = await fetchRef.current()
      if (alive.current) setState({ data, error: '', loading: false })
    } catch (e) {
      if (alive.current) setState((s) => ({ ...s, error: e.message, loading: false }))
    }
  }, [])

  useEffect(() => {
    alive.current = true
    if (!enabled) { setState({ data: null, error: '', loading: false }); return () => { alive.current = false } }
    refresh()
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') refresh() }, ms)
    return () => { alive.current = false; clearInterval(t) }
  }, [enabled, ms, refresh, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps

  return { ...state, refresh }
}
