import { useSyncExternalStore, type ReactNode } from 'react'
import type { createRouter, Route } from './router'
/** 不引入第二套页面框架；应用既有 Taro/Expo 独立原生页面时可不使用本组件。 */
export function RouteHost({
  router,
  screens,
  fallback,
}: {
  router: ReturnType<typeof createRouter>
  screens: Readonly<Record<string, (route: Route) => ReactNode>>
  fallback?: ReactNode
}) {
  const page = useSyncExternalStore(router.subscribe, router.get, router.get)
  return <>{Object.hasOwn(screens, page.name) ? screens[page.name](page) : fallback}</>
}
