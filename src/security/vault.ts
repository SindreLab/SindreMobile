import type { Result } from '../platform/capability.ts'

export type OwnedSealedFile = Readonly<{
  format: 'sindremobile-owned-file/1'
  keyId: string
  encrypted: Uint8Array
}>
type FileDriver = {
  /** 提供当前账号/工作区已授权的密钥，获取或验证数据均不能偷偷生成替代密钥。 */
  seal(keyId: string, bytes: Uint8Array): Promise<Uint8Array>
  open(keyId: string, sealed: Uint8Array): Promise<Uint8Array>
}
const maxBytes = 8 * 1024 * 1024
const format = 'sindremobile-owned-file/1' as const
function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,72}$/.test(value)
}
function failed<T>(reason: 'unsupported' | 'execution_failed', message: string): Result<T> {
  return { ok: false, reason, message }
}
function checked(bytes: unknown, maximum: number) {
  return bytes instanceof Uint8Array && bytes.byteLength <= maximum
}
/** 为本应用自有数据加密。调用方负责从已授权来源选择数据，以及成功后是否写盘；库不会扫描目录或覆盖原件。 */
export function createFileVault(driver?: FileDriver) {
  async function encryptFile(bytes: Uint8Array, keyId: string): Promise<Result<OwnedSealedFile>> {
    if (!driver) return failed('unsupported', '当前宿主没有可用的安全文件服务。')
    if (!validId(keyId) || !checked(bytes, maxBytes))
      return failed('execution_failed', '文件或密钥标识无效；单次最多 8 MiB。')
    try {
      const ciphertext = await driver.seal(keyId, bytes.slice())
      if (!checked(ciphertext, maxBytes + 28) || ciphertext.byteLength !== bytes.byteLength + 28)
        throw Error()
      return { ok: true, value: Object.freeze({ format, keyId, encrypted: ciphertext.slice() }) }
    } catch {
      return failed('execution_failed', '当前账户的文件密钥不可用，未保存明文。')
    }
  }
  async function decryptFile(file: OwnedSealedFile): Promise<Result<Uint8Array>> {
    if (!driver) return failed('unsupported', '当前宿主没有可用的安全文件服务。')
    if (
      !file ||
      file.format !== format ||
      !validId(file.keyId) ||
      !checked(file.encrypted, maxBytes + 28) ||
      file.encrypted.byteLength < 28
    ) {
      return failed('execution_failed', '这不是本应用支持的密封文件。')
    }
    try {
      const result = await driver.open(file.keyId, file.encrypted.slice())
      if (!checked(result, maxBytes) || result.byteLength + 28 !== file.encrypted.byteLength)
        throw Error()
      return { ok: true, value: result.slice() }
    } catch {
      return failed('execution_failed', '文件未通过认证，或本人密钥不可用。没有输出内容。')
    }
  }
  return { encryptFile, decryptFile }
}
/** 用内建 Web Crypto 处理自己的文件。openKey 由宿主保管并按身份返回不可导出的 AES-GCM 密钥；不读取或导出密钥字节。 */
export function webFileVault(
  openKey: (keyId: string) => Promise<CryptoKey | undefined>,
  provider: Crypto | undefined = globalThis.crypto,
) {
  if (!provider?.subtle || typeof provider.getRandomValues !== 'function') return createFileVault()
  const context = (id: string) => new TextEncoder().encode(format + ':' + id)
  async function key(id: string, use: KeyUsage) {
    const value = await openKey(id)
    if (
      !value ||
      value.type !== 'secret' ||
      value.extractable ||
      value.algorithm.name !== 'AES-GCM' ||
      (value.algorithm as AesKeyAlgorithm).length !== 256 ||
      !value.usages.includes(use)
    )
      throw Error()
    return value
  }
  return createFileVault({
    async seal(id, bytes) {
      const k = await key(id, 'encrypt')
      const iv = provider.getRandomValues(new Uint8Array(12))
      const out = await provider.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: context(id), tagLength: 128 },
        k,
        new Uint8Array(bytes),
      )
      const sealed = new Uint8Array(12 + out.byteLength)
      sealed.set(iv)
      sealed.set(new Uint8Array(out), 12)
      return sealed
    },
    async open(id, bytes) {
      const k = await key(id, 'decrypt')
      return new Uint8Array(
        await provider.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: context(id), tagLength: 128 },
          k,
          bytes.slice(12),
        ),
      )
    },
  })
}
/** 会话密钥不导出、不写普通存储或云端。不适合保存本次进程结束后还需打开的文件。 */
export async function createSessionVault(): Promise<Result<ReturnType<typeof createFileVault>>> {
  const provider = globalThis.crypto
  if (!provider?.subtle || typeof provider.getRandomValues !== 'function')
    return failed('unsupported', '此宿主未提供 Web Crypto。')
  try {
    const key = await provider.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    return {
      ok: true,
      value: webFileVault(async (id) => (id === 'session' ? key : undefined), provider),
    }
  } catch {
    return failed('execution_failed', '无法在该宿主创建本次会话密钥。')
  }
}
