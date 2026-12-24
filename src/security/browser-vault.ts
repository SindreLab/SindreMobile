import type { Result } from '../platform/capability.ts'
import { webFileVault } from './vault.ts'

const STORE = 'nonexportableKeys'
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,72}$/.test(v)
const failed = <T>(message: string): Result<T> => ({ ok: false, reason: 'execution_failed', message })
function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = operation(tx.objectStore(STORE))
    let value: T
    request.onsuccess = () => {
      value = request.result
    }
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(tx.error ?? request.error ?? Error('transaction aborted'))
    tx.onerror = () => {
      /* transaction abort is the final verdict */
    }
  })
}
/** 浏览器同源私有小文件。打开时只取得 IndexedDB；只有显式 provision 才创建密钥。非硬件 Keystore。 */
export async function openLocalFileVault(scope: string) {
  if (!id(scope))
    return { ok: false, reason: 'execution_failed', message: '需要本人账户的不透明存储标识。' } as const
  const wc = globalThis.crypto,
    idb = globalThis.indexedDB
  if (!wc?.subtle || !idb)
    return { ok: false, reason: 'unsupported', message: '此宿主没有持久 Web Crypto 密钥服务。' } as const
  let db: IDBDatabase
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = idb.open('sindremobile.owned-files.v1', 1)
      let settled = false
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE)
      }
      open.onblocked = () => {
        settled = true
        reject(Error('database blocked'))
      }
      open.onerror = () => {
        settled = true
        reject(Error('database unavailable'))
      }
      open.onsuccess = () => {
        if (settled) {
          open.result.close()
          return
        }
        settled = true
        resolve(open.result)
      }
    })
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      message: '同源密钥存储未能打开；不会改用普通存储。',
    } as const
  }
  let closed = false
  const close = () => {
    if (!closed) {
      closed = true
      db.close()
    }
  }
  db.onversionchange = close
  const slot = (name: string) => scope + ':' + name
  const get = (name: string) => run<CryptoKey | undefined>(db, 'readonly', (s) => s.get(slot(name)))
  const vault = webFileVault(async (name) => (closed ? undefined : get(name)), wc)
  async function provision(name: string): Promise<Result<'created' | 'exists'>> {
    if (closed || !id(name)) return failed('密钥存储已关闭或标识无效。')
    try {
      if (await get(name)) return { ok: true, value: 'exists' }
      const k = await wc.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ])
      try {
        await run(db, 'readwrite', (s) => s.add(k, slot(name)))
      } catch {
        // 并发创建时只接受已提交的同名密钥，不覆盖另一个窗口的密钥。
        if (await get(name)) return { ok: true, value: 'exists' }
        return failed('浏览器无法保存不可导出密钥。未启用持久文件保护。')
      }
      return { ok: true, value: 'created' }
    } catch {
      return failed('浏览器无法读取或保存当前密钥。')
    }
  }
  async function forget(
    name: string,
    confirm: (keyId: string) => boolean | Promise<boolean>,
  ): Promise<Result<boolean>> {
    if (closed || !id(name) || typeof confirm !== 'function') return failed('缺少有效的密钥标识和确认。')
    try {
      if (!(await get(name))) return { ok: true, value: false }
      if ((await confirm(name)) !== true)
        return { ok: false, reason: 'cancelled', message: '保留了原密钥。' }
      if (closed) return failed('密钥存储已关闭。')
      await run(db, 'readwrite', (s) => s.delete(slot(name)))
      return { ok: true, value: true }
    } catch {
      return failed('未确认删除成功。')
    }
  }
  return { ok: true, value: { ...vault, provision, forget, close } } as const
}
