import type { Result } from '../platform/capability.ts'

export type DeviceKeyStore = 'android-keystore' | 'ios-secure-enclave'
/** 应用自有小文件；和浏览器设备、其他账号或另一部手机的保险箱不互通。 */
export type DeviceSealedFile = Readonly<{
  format: 'sindremobile-device-file/1'
  store: DeviceKeyStore
  keyId: string
  encrypted: Uint8Array
}>
export interface DeviceVaultHost {
  keyStore(): Promise<DeviceKeyStore | null>
  provision(scope: string, id: string): Promise<'created' | 'exists'>
  hasKey(scope: string, id: string): Promise<boolean>
  remove(scope: string, id: string): Promise<boolean>
  seal(scope: string, id: string, data: Uint8Array): Promise<Uint8Array | ArrayBuffer>
  open(scope: string, id: string, data: Uint8Array): Promise<Uint8Array | ArrayBuffer>
}

const cap = 8 * 1024 * 1024
const format = 'sindremobile-device-file/1' as const
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._-]{1,72}$/.test(value)
const fail = <T>(message: string): Result<T> => ({ ok: false, reason: 'execution_failed', message })
function bytes(value: unknown, max: number): Uint8Array {
  const a = value instanceof ArrayBuffer ? new Uint8Array(value) : value
  if (!(a instanceof Uint8Array) || a.byteLength > max) throw Error('数据无效或超限。')
  return a
}
export interface DeviceFileVault {
  readonly store: DeviceKeyStore
  provision(id: string): Promise<Result<'created' | 'exists'>>
  encryptFile(data: Uint8Array, id: string): Promise<Result<DeviceSealedFile>>
  decryptFile(file: DeviceSealedFile): Promise<Result<Uint8Array>>
  forget(id: string, confirm: (id: string) => boolean | Promise<boolean>): Promise<Result<boolean>>
  close(): void
}

/** 打开本人账户绑定的原生保险箱；只检查能力，只有显式 provision 才建钥，不复制密钥到 JS。 */
export async function openDeviceFileVault(scope: string, host?: DeviceVaultHost | null): Promise<Result<DeviceFileVault>> {
  if (!validId(scope)) return fail('需要当前账户的不透明存储标识。')
  if (!host) return { ok: false, reason: 'unsupported', message: '当前宿主没有原生设备密钥托管，不会改用明文。' }
  let store: DeviceKeyStore | null
  try { store = await host.keyStore() } catch { return { ok: false, reason: 'unavailable', message: '设备密钥服务暂不可用。' } }
  if (store !== 'android-keystore' && store !== 'ios-secure-enclave')
    return { ok: false, reason: 'unsupported', message: '此设备没有受支持的不可导出密钥服务。' }
  const device = store
  let closed = false
  const check = (id: unknown) => { if (closed || !validId(id)) throw Error('保险箱已关闭或标识无效。') }
  return { ok: true, value: {
    store: device,
    close() { closed = true },
    async provision(id) {
      try {
        check(id)
        const state = await host.provision(scope, id)
        check(id)
        if (state !== 'created' && state !== 'exists') throw Error()
        return { ok: true, value: state }
      } catch { return fail('无法在此设备创建或确认账户密钥。') }
    },
    async encryptFile(data, id) {
      try {
        check(id)
        const input = bytes(data, cap).slice()
        const ciphertext = bytes(await host.seal(scope, id, input), cap + 512)
        check(id)
        if (ciphertext.length <= input.length || ciphertext.length - input.length > 512) throw Error()
        return { ok: true, value: Object.freeze({ format, store: device, keyId: id, encrypted: ciphertext.slice() }) }
      } catch { return fail('设备没有此账户密钥或无法加密；没有写盘。') }
    },
    async decryptFile(file) {
      try {
        check(file?.keyId)
        if (file.format !== format || file.store !== device) throw Error()
        const ciphertext = bytes(file.encrypted, cap + 512).slice()
        if (ciphertext.length === 0) throw Error()
        const plain = bytes(await host.open(scope, file.keyId, ciphertext), cap)
        check(file.keyId)
        if (plain.length >= ciphertext.length || ciphertext.length - plain.length > 512) throw Error()
        return { ok: true, value: plain.slice() }
      } catch { return fail('文件不匹配、未通过认证或原设备密钥不可用。没有输出内容。') }
    },
    async forget(id, confirm) {
      try {
        check(id)
        if (typeof confirm !== 'function') return fail('删除设备密钥必须由用户明确确认。')
        if (!(await host.hasKey(scope, id))) { check(id); return { ok: true, value: false } }
        check(id)
        if ((await confirm(id)) !== true) return { ok: false, reason: 'cancelled', message: '保留了原密钥。' }
        check(id)
        const removed = await host.remove(scope, id)
        check(id)
        if (typeof removed !== 'boolean') throw Error()
        return { ok: true, value: removed }
      } catch { return fail('未确认设备密钥删除成功。') }
    },
  } }
}
