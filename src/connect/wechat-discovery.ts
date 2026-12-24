import { issue, method, systemInfo, wechat } from '../platform/wechat.ts'
import type { NearbyAdvertisement } from './index.ts'
import type { Reason, Result } from '../platform/capability.ts'

type ServiceEvent = { serviceType?: string; serviceName?: string }
type Handler = (value?: ServiceEvent) => void
type Bind = (handler: Handler) => void
type Start = (o: { serviceType: string; success(): void; fail(e: unknown): void }) => void
type Stop = (o: { complete(): void }) => void
const required = ['startLocalServiceDiscovery', 'stopLocalServiceDiscovery', 'onLocalServiceFound',
  'offLocalServiceFound', 'onLocalServiceLost', 'offLocalServiceLost', 'onLocalServiceDiscoveryStop', 'offLocalServiceDiscoveryStop']
const leases = new WeakMap<object, object>()

/** 平台浏览只需一次取消通知；此窄接口不冒充可传给 fetch 的 DOM AbortSignal。 */
export type DiscoverySignal = { readonly aborted: boolean; addEventListener(type: 'abort', callback: () => void, options?: {once: boolean}): void
  removeEventListener(type: 'abort', callback: () => void): void }
export function discoveryController(): {signal: DiscoverySignal; abort(): void} {
  if (typeof AbortController === 'function') return new AbortController()
  // 微信 JSCore 不一定有 DOM / AbortController；只取消自己的一次浏览，不安装全局 polyfill。
  let aborted = false
  const listeners = new Set<() => void>()
  return {
    signal: { get aborted() { return aborted }, addEventListener: (_, fn) => { if (!aborted) listeners.add(fn) },
      removeEventListener: (_, fn) => { listeners.delete(fn) } },
    abort() { if (aborted) return; aborted = true; for (const fn of listeners) fn(); listeners.clear() },
  }
}
type DiscoveryDriver = { mode: 'platform_discovery'; discover(scope: { service: '_sindremobile._tcp.'; maxPeers: number;
  signal: DiscoverySignal; windowMs: number }): Promise<Result<readonly NearbyAdvertisement[]>> }


/** 微信 Android 端只浏览本产品固定的 DNS-SD 服务。没有本地授权、身份认证或文件读写的默认同意。 */
export function wechatDiscovery(): DiscoveryDriver | undefined {
  const host = wechat()
  if (!host.runtime) return
  const wx = host.runtime
  if (!required.every(name => typeof wx[name] === 'function')) return
  const platform = systemInfo<{platform?: string}>(host, 'getDeviceInfo')?.platform ??
    systemInfo<{platform?: string}>(host, 'getSystemInfoSync')?.platform
  // 只公布已接的平台接口；iOS 微信、开发者工具和普通 H5 不能据此声称具备设备发现。
  if (platform?.toLowerCase() !== 'android') return
  let scanId = 0
  return {
    mode: 'platform_discovery',
    async discover({ service, maxPeers, signal, windowMs }) {
      type Results = Result<readonly NearbyAdvertisement[]>
      const failure = (reason: Reason): Results => ({ ok: false, reason, message: '局域网发现未完成。' })
      if (signal.aborted) return failure('cancelled')
      if (leases.has(wx)) return failure('unavailable')
      const lease = {}, epoch = ++scanId
      leases.set(wx, lease)
      return new Promise<Results>(resolve => {
        const rows = new Map<string, NearbyAdvertisement>(), detach: (() => void)[] = []
        let sequence = 0, done = false, started = false, askedToStop = false
        let sampleTimer: ReturnType<typeof setTimeout> | undefined
        // 官方搜索最长约 30 秒。迟到回调只能结束自己的那次搜索，不干扰另一页面。
        const release = () => {
          if (leases.get(wx) === lease) leases.delete(wx)
          clearTimeout(watchdog)
        }
        const watchdog = setTimeout(() => { release(); finish(failure('unavailable'), false) }, 31_000)
        function stopOurs() {
          if (!started || askedToStop || leases.get(wx) !== lease) return
          askedToStop = true
          try { method<Stop>(host, 'stopLocalServiceDiscovery')({ complete: release }) } catch { /* 宿主自停后释放 */ }
        }
        function finish(result: Results, shouldStop: boolean) {
          if (done) return
          done = true
          if (sampleTimer !== undefined) clearTimeout(sampleTimer)
          signal.removeEventListener('abort', cancel)
          for (const off of detach) { try { off() } catch { /* 不碰其他监听器 */ } }
          if (shouldStop) stopOurs()
          resolve(result)
        }
        const cancel = () => finish(failure('cancelled'), true)
        const label = (e?: ServiceEvent) => typeof e?.serviceType === 'string' &&
          e.serviceType.length <= 64 && e.serviceType.toLowerCase().replace(/\.?$/, '.') === service &&
          typeof e.serviceName === 'string' && e.serviceName.length > 0 && e.serviceName.length <= 255 ? e.serviceName : ''
        function on(name: string, handler: Handler) {
          const off = method<Bind>(host, 'offLocalService' + name)
          method<Bind>(host, 'onLocalService' + name)(handler)
          detach.push(() => off(handler))
        }
        try {
          on('Found', e => {
            if (!started || done) return
            const name = label(e)
            if (name && !rows.has(name) && rows.size < maxPeers) rows.set(name, { id: 'wx-' + epoch + '-' + (++sequence), label: name })
          })
          on('Lost', e => { if (started && !done) rows.delete(label(e)) })
          on('DiscoveryStop', () => {
            if (!started || done) return
            release()
            finish({ ok: true, value: [...rows.values()] }, false)
          })
          signal.addEventListener('abort', cancel, { once: true })
          method<Start>(host, 'startLocalServiceDiscovery')({
            serviceType: service,
            success() {
              if (started || leases.get(wx) !== lease) return
              started = true
              if (done) { stopOurs(); return }
              sampleTimer = setTimeout(() => finish({ ok: true, value: [...rows.values()] }, true), windowMs)
            },
            fail(cause) {
              if (started || leases.get(wx) !== lease) return
              release()
              const msg = (cause as { errMsg?: unknown } | null)?.errMsg
              const reason = typeof msg === 'string' && /scan task already exist/i.test(msg) ? 'unavailable' : issue(cause).reason
              finish(failure(reason), false)
            },
          })
        } catch (cause) {
          if (!started) release()
          finish(failure(issue(cause).reason), started)
        }
      })
    },
  }
}
