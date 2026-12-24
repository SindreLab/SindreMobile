import { createState } from '../state/index.ts'
export type RouteParams = Readonly<Record<string, string | number | boolean>>
export type Route = Readonly<{ name: string; params: RouteParams }>
export interface NavigationHost {
  push(path: string): Promise<unknown> | unknown
  replace(path: string): Promise<unknown> | unknown
  back(): Promise<unknown> | unknown
}
const validName = (x: unknown) => typeof x === 'string' && /^[A-Za-z][\w.-]{0,63}$/.test(x)
const validPath = (x: unknown) =>
  typeof x === 'string' && /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(x)
function snapshot(name: string, params: RouteParams): Route {
  const clean: Record<string, string | number | boolean> = Object.create(null),
    pairs = Object.entries(params)
  if (pairs.length > 16) throw Error('路由参数过多。')
  for (const [k, v] of pairs) {
    if (
      !validName(k) ||
      !['string', 'number', 'boolean'].includes(typeof v) ||
      (typeof v === 'number' && !Number.isFinite(v)) ||
      String(v).length > 300
    )
      throw Error('路由参数无效。')
    clean[k] = v
  }
  return Object.freeze({ name, params: Object.freeze(clean) })
}
function suffix(p: RouteParams) {
  return Object.keys(p)
    .sort()
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k])))
    .join('&')
}
/** 同一业务屏幕栈可直接由 RouteHost 渲染，也可注入 Taro/Expo Router 官方导航器。不允许跳任意 URL。 */
export function createRouter(
  routes: Readonly<Record<string, string>>,
  initial: string,
  host?: NavigationHost,
) {
  const registry = new Map<string, string>()
  function register(name: string, path: string) {
    if (!validName(name) || !validPath(path)) throw Error('路由需有有效名称及应用内路径。')
    const old = registry.get(name)
    if ((old && old !== path) || [...registry].some(([n, p]) => n !== name && p === path))
      throw Error('同名或同路径路由不能重复定义。')
    registry.set(name, path)
  }
  for (const [k, p] of Object.entries(routes)) register(k, p)
  if (!registry.has(initial)) throw Error('起始页没有注册。')
  const history = createState<readonly Route[]>(Object.freeze([snapshot(initial, {})]))
  let active = false
  async function change(op: 'push' | 'replace' | 'back', name?: string, params: RouteParams = {}) {
    if (active) throw Error('上一次导航仍在进行。')
    active = true
    try {
      const stack = history.get(),
        last = stack[stack.length - 1]
      if (op === 'back') {
        if (stack.length <= 1) return last
        await host?.back()
        history.set(Object.freeze(stack.slice(0, -1)))
        return stack[stack.length - 2]
      }
      if (!name || !registry.has(name)) throw Error('页面未注册。')
      const item = snapshot(name, params),
        s = suffix(item.params)
      if (last.name === name && s === suffix(last.params)) return last
      if (op === 'push' && stack.length >= 32) throw Error('当前页面栈已满。')
      const target = registry.get(name)! + (s ? '?' + s : '')
      if (host) await host[op](target)
      history.set(Object.freeze([...(op === 'push' ? stack : stack.slice(0, -1)), item]))
      return item
    } finally {
      active = false
    }
  }
  return {
    register,
    get: () => history.get().at(-1)!,
    getStack: history.get,
    subscribe: history.subscribe,
    push: (name: string, params: RouteParams = {}) => change('push', name, params),
    replace: (name: string, params: RouteParams = {}) => change('replace', name, params),
    back: () => change('back'),
  }
}
export const router = createRouter({ home: '/pages/index/index' }, 'home')
/** 对接已有的 Taro 实例，不添加新的路由依赖；微信/H5 的可导航页需同时写入 app.config。 */
export function taroNavigation(t: {
  navigateTo: (o: { url: string }) => Promise<unknown>
  redirectTo: (o: { url: string }) => Promise<unknown>
  navigateBack: (o: { delta: number }) => Promise<unknown>
}): NavigationHost {
  return {
    push: (path) => t.navigateTo({ url: path }),
    replace: (path) => t.redirectTo({ url: path }),
    back: () => t.navigateBack({ delta: 1 }),
  }
}
/** Expo Router 可直接提供 push/replace/back；传入具体应用的现有 router，不自动安装它。 */
export function expoNavigation(e: NavigationHost): NavigationHost {
  return { push: (p) => e.push(p), replace: (p) => e.replace(p), back: () => e.back() }
}
