import { NativeIssue, optional } from '../../platform/wechat.ts'

export type LocationFix = { latitude: number; longitude: number; accuracy: number | null; crs: 'WGS84' }
export type Coordinates = { latitude: number; longitude: number; accuracy?: number | null }
export type LocationHost = { platform: string; read?: (timeoutMs: number) => Promise<Coordinates> }
export interface ExpoLocationHost {
  getForegroundPermissionsAsync(): Promise<{ granted: boolean; status: string; canAskAgain: boolean }>
  requestForegroundPermissionsAsync(): Promise<{ granted: boolean; status: string; canAskAgain: boolean }>
  hasServicesEnabledAsync(): Promise<boolean>
  getCurrentPositionAsync(options: { mayShowUserSettingsDialog: false }): Promise<{ coords: Coordinates }>
}

function normalize(c: Coordinates): LocationFix {
  if (!c || !Number.isFinite(c.latitude) || Math.abs(c.latitude) > 90 ||
      !Number.isFinite(c.longitude) || Math.abs(c.longitude) > 180)
    throw new NativeIssue('unavailable', '设备未返回有效坐标。')
  const a = c.accuracy
  return { latitude: c.latitude, longitude: c.longitude,
    accuracy: typeof a === 'number' && Number.isFinite(a) && a >= 0 ? a : null, crs: 'WGS84' }
}

/** 同一实例不重复打开定位或授权流程；结束后不保留坐标。 */
export function createLocation(current: () => LocationHost) {
  let busy = false
  return {
    /** 用户点击后 await location.get()；前台单次读取，不启动监听。 */
    get(options: { timeoutMs?: number } = {}) {
      const host = current()
      return optional('location.get', host, async () => {
        const timeout = options?.timeoutMs ?? 15_000
        if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120_000)
          throw new NativeIssue('execution_failed', '超时应为 1–120000 毫秒。')
        if (!host.read) throw new NativeIssue('unsupported')
        if (busy) throw new NativeIssue('unavailable', '已有一次定位正在进行。')
        busy = true
        try { return normalize(await host.read(timeout)) }
        finally { busy = false }
      })
    },
  }
}

/** Promise 型原生单次定位没有取消 API；停止等待，丢弃迟到的结果，不创建后台监听。 */
export function withDeadline<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new NativeIssue('unavailable', '未能及时获得定位。')), timeoutMs)
    pending.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}

/** 只走前台、单次的系统定位；拒绝后不循环请权，亦不让定位请求悄悄进入后台。 */
export function expoPosition(api: ExpoLocationHost, foreground: () => boolean) {
  return async (timeoutMs: number) => {
    const check = () => { if (!foreground()) throw new NativeIssue('unavailable', '请回到应用前台后再定位。') }
    check()
    if (!(await api.hasServicesEnabledAsync())) throw new NativeIssue('unavailable', '系统定位服务未开启。')
    let permission = await api.getForegroundPermissionsAsync()
    check()
    if (!permission.granted && permission.status === 'undetermined' && permission.canAskAgain)
      permission = await api.requestForegroundPermissionsAsync()
    if (!permission.granted || permission.status !== 'granted') throw new NativeIssue('permission_denied')
    check()
    const fix = await withDeadline(api.getCurrentPositionAsync({ mayShowUserSettingsDialog: false }), timeoutMs)
    check()
    return fix.coords
  }
}
