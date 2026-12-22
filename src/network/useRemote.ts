import { useCallback, useEffect, useRef, useState } from 'react'
import { http } from './index'

/** 一次只发一个请求。切换地址/卸载时丢弃旧结果；支持 AbortController 的端同时取消请求。 */
export function useRemote<T>(url: string, decode?: (raw: unknown) => T) {
  const [state, setState] = useState<{ data?: T; error?: string; busy: boolean }>({ busy: true })
  const current = useRef<symbol | null>(null)
  const controller = useRef<AbortController | null>(null)
  const reload = useCallback(async () => {
    if (current.current) return
    const id = Symbol('request')
    current.current = id
    const abort = typeof AbortController === 'function' ? new AbortController() : null
    controller.current = abort
    setState(old => ({ data: old.data, busy: true }))
    try {
      const raw = await http.get<T>(url, { signal: abort?.signal })
      const data = decode ? decode(raw) : raw
      if (current.current === id) setState({ data, busy: false })
    } catch {
      if (current.current === id) setState(old => ({ data: old.data, busy: false, error: '请求暂时失败，请重试。' }))
    } finally {
      if (current.current === id) { current.current = null; controller.current = null }
    }
  }, [url, decode])
  useEffect(() => {
    setState({ busy: true })
    void reload()
    return () => { current.current = null; controller.current?.abort(); controller.current = null }
  }, [reload])
  return { ...state, reload }
}
