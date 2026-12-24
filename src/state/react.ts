import { useSyncExternalStore } from 'react'
import type { State } from './index'
/** 使用 React 官方外部订阅机制；服务端渲染请提供该请求的独立快照。 */
export function useStore<T>(store: State<T>, serverSnapshot: () => T = store.get) {
  return useSyncExternalStore(store.subscribe, store.get, serverSnapshot)
}
