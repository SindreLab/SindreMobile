import { checkedText, method, native, NativeIssue, optional, systemInfo, wechat, type WechatContext } from '../../platform/wechat.ts'

/** 不暴露 BSSID、无线信号或底层响应。null 表示确知无线开关关闭；未知会返回失败。 */
export type WifiConnection = { ssid: string }
type WifiReply = { wifi?: { SSID?: string } }
const busy = new WeakSet<object>()
const reasonText = { unsupported: '此端未接入 Wi-Fi 操作。可在设备 Wi-Fi 设置中手动处理。' }

function enabled(host: WechatContext) {
  return systemInfo<{ wifiEnabled?: boolean }>(host, 'getSystemSetting')?.wifiEnabled
}
const read = (host: WechatContext) => native<WifiReply>(host, 'getConnectedWifi', { partialInfo: true })

/** 仅在宿主明确说未初始化（12000）时接管模块；不会关闭调用者预先打开的模块。 */
async function useModule<T>(host: WechatContext, use: (snapshot: WifiReply | NativeIssue) => Promise<T>): Promise<T> {
  method(host, 'getConnectedWifi')
  const device = host.runtime!
  if (busy.has(device)) throw new NativeIssue('unavailable', '已有一个 Wi-Fi 操作，请等待完成。')
  busy.add(device)
  let owned = false
  let result: T
  let succeeded = false
  try {
    let snapshot = await read(host).catch((fault: NativeIssue) => fault)
    if (snapshot instanceof NativeIssue && snapshot.code === 12000) {
      method(host, 'stopWifi')
      await native(host, 'startWifi').catch(classify)
      owned = true
      snapshot = await read(host).catch((fault: NativeIssue) => fault)
    }
    result = await use(snapshot)
    succeeded = true
  } finally {
    try {
      if (owned) await native(host, 'stopWifi', {}, { timeoutMs: 1500 })
    } catch { if (succeeded) throw new NativeIssue('unavailable', '尚未确认 Wi-Fi 模块已释放。') }
    finally { busy.delete(device) }
  }
  return result
}
function classify(fault: NativeIssue): never {
  switch (fault.code) {
    case 12001: throw new NativeIssue('unsupported')
    case 12002: throw new NativeIssue('execution_failed', 'Wi-Fi 密码不正确。')
    case 12003: case 12004: throw new NativeIssue('unavailable', '连接未确认，暂时不要重复提交。')
    case 12005: throw new NativeIssue('unavailable', 'Wi-Fi 已关闭，请在系统设置中开启后重试。')
    case 12006: throw new NativeIssue('unavailable', '系统定位服务未开启，请按设备提示检查。')
    case 12007: throw new NativeIssue('permission_denied', '未授权连接 Wi-Fi，可手动连接后再检查。')
    case 12009: throw new NativeIssue('unavailable', '系统不允许配置此 Wi-Fi，可前往系统设置检查。')
    case 12011: throw new NativeIssue('unavailable', '回到应用前台后再连接 Wi-Fi。')
    case 12013: throw new NativeIssue('unavailable', '系统保存的 Wi-Fi 配置可能失效，可在设备设置中重新连接。')
    default: throw fault
  }
}
function toConnection(snapshot: WifiReply | NativeIssue): WifiConnection | null {
  if (snapshot instanceof NativeIssue) return snapshot.code === 12005 ? null : classify(snapshot)
  const ssid = snapshot?.wifi?.SSID
  if (typeof ssid !== 'string' || !ssid.length) throw new NativeIssue('unavailable', '没有读到当前 Wi-Fi 名称，不能判断是否连接。')
  return { ssid }
}
async function getConnected(host: WechatContext) {
  method(host, 'getConnectedWifi')
  if (enabled(host) === false) return null
  return useModule(host, async snapshot => toConnection(snapshot))
}

/** 微信官方宿主提供 Wi-Fi 查询和连接；本 SDK 仅在主动调用后执行。 */
export const wifi = {
  /** 例：const link = await wifi.getConnected() */
  async getConnected() {
    const host = wechat()
    return optional('wifi.getConnected', host, () => getConnected(host), reasonText)
  },
  /** 例：await wifi.isConnected('Office')；SSID 精确、区分大小写匹配。 */
  async isConnected(ssid: string) {
    const host = wechat()
    return optional('wifi.isConnected', host, async () => {
      checkedText(ssid, '请输入要检查的 Wi-Fi 名称。')
      return (await getConnected(host))?.ssid === ssid
    }, reasonText)
  },
  /** 例：在用户点击后 await wifi.connect('Office', password)；不保存密码、不自动重试。 */
  async connect(ssid: string, password: string) {
    const host = wechat()
    return optional('wifi.connect', host, async () => {
      checkedText(ssid, '请输入要连接的 Wi-Fi 名称。')
      if (typeof password !== 'string') throw new NativeIssue('execution_failed', '请提供该 Wi-Fi 的密码；开放网络传空字符串。')
      method(host, 'connectWifi')
      if (enabled(host) === false) throw new NativeIssue('unavailable', '请先在系统设置中开启 Wi-Fi。')
      return useModule(host, async snapshot => {
        if (!(snapshot instanceof NativeIssue) && snapshot?.wifi?.SSID === ssid) return { ssid }
        if (snapshot instanceof NativeIssue && (['permission_denied', 'unsupported', 'cancelled', 'unavailable'].includes(snapshot.reason) ||
            [12001, 12005, 12006, 12007, 12009, 12011].includes(snapshot.code ?? -1))) classify(snapshot)
        try { await native(host, 'connectWifi', { SSID: ssid, password }, { timeoutMs: 22_000 }) }
        catch (fault) { classify(fault as NativeIssue) }
        const verified = await read(host).then(toConnection, classify)
        if (verified?.ssid !== ssid) throw new NativeIssue('unavailable', '暂未确认已连接到指定 Wi-Fi，可在设备设置中查看，然后重新检测。')
        return verified
      })
    }, reasonText)
  },
  /** 例：await wifi.openSettings()；本批没有经验证的通用 Wi-Fi 设置直达能力。 */
  async openSettings() {
    const host = wechat()
    return optional<never>('wifi.openSettings', host, async () => { throw new NativeIssue('unsupported') },
      { unsupported: '当前版本不能直接打开 Wi-Fi 设置。请打开设备设置，选择 Wi-Fi。' })
  },
}
