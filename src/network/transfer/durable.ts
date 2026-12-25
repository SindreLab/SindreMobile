import {capabilityFailure, type Reason, type Result} from '../../platform/capability.ts'
import type {MobileFile} from '../../storage/file/reference.ts'
import {downloadName, type TransferOptions} from './task.ts'
import type {ResumeDownload, ResumeState} from './resume.ts'

/** 给资源指定账户内唯一、不含个人信息的任务键，即可在应用重新打开后续传。 */
export interface ResumableOptions {maxBytes?: number; resumeKey?: string}
export const blockBytes = 1024 * 1024
export type Header = {schema: 1; source: string; etag: string; total: number}
export interface JobStore {
  header(): Promise<unknown>
  init(record: Header): Promise<void>
  size(index: number): Promise<number | undefined>
  read(index: number): Promise<Uint8Array>
  put(index: number, bytes: Uint8Array): Promise<void>
  deliver(name: string, total: number, parts: AsyncIterable<Uint8Array>): Promise<MobileFile>
  clear(): Promise<void>
}
export class ResumeIssue extends Error {
  readonly reason: Reason
  constructor(reason: Reason) {super(reason); this.reason = reason}
}
export interface AbortLink {
  /** 始终只登记当前请求；如果已被取消，登记时立即取消。 */
  bind(abort?: () => void): void
  check(): void
}
export interface RangeReply {
  status: number
  header(name: string): string | null
  bytes(expected: number): Promise<Uint8Array>
  close(): Promise<void>
}
export type RangeFetch = (url: string, start: number, end: number, tag: string | undefined, abort: AbortLink) => Promise<RangeReply>
export interface DurableHost {
  platform: string
  fetchRange?: RangeFetch
  withStore?<T>(id: string, work: (store: JobStore) => Promise<T>): Promise<T>
}
type Success = {done: boolean; received: number; total: number; file?: MobileFile}
const active = new Set<string>()
const issue = (reason: Reason): never => {throw new ResumeIssue(reason)}
const validTag = (tag: unknown): tag is string => typeof tag === 'string' && /^"[\x21\x23-\x7e\x80-\xff]{0,510}"$/.test(tag)
const length = (s: string | null) => s !== null && /^\d+$/.test(s) && Number.isSafeInteger(+s) ? +s : undefined
const messages: Record<Reason,string> = {
  cancelled: '已暂停。下次打开应用可从最后一个完整保存的分块继续。',
  unsupported: '当前宿主不支持持久化续传；可以显式选择普通下载。',
  unavailable: '任务忙、超时、超过大小限制、资源身份或 Range 响应不匹配；没有拼接或覆盖已有数据。',
  execution_failed: '网络或本地写入未完成。可重试；若局部数据损坏，请丢弃该任务后重新下载。',
  permission_denied: '没有权限访问此任务的私有存储。',
}
function checkedHeader(raw: unknown, source: string, max: number): Header | undefined {
  if (raw === undefined) return
  const h = raw as Partial<Header> | null
  if (!h || h.schema !== 1 || typeof h.source !== 'string' || !validTag(h.etag) ||
    !Number.isSafeInteger(h.total) || h.total! < 0) return issue('execution_failed')
  if (h.source !== source || h.total! > max) return issue('unavailable')
  return h as Header
}
function checkResponse(r: RangeReply, start: number, end: number, old: Header | undefined, max: number, source: string): Header {
  const etag = r.header('etag'), encoding = r.header('content-encoding'), count = r.header('content-length')
  if (!validTag(etag) || (encoding && encoding.toLowerCase() !== 'identity') || (old && old.etag !== etag)) return issue('unavailable')
  let total: number
  if (r.status === 206) {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.header('content-range') ?? '')
    if (!match || +match[1] !== start) return issue('unavailable')
    total = +match[3]
    if (!Number.isSafeInteger(total) || total <= start || +match[2] !== Math.min(end, total - 1)) return issue('unavailable')
    if (count !== null && length(count) !== +match[2] - start + 1) return issue('unavailable')
  } else if (r.status === 200 && start === 0 && !old) {
    // 无 Range 的小文件可一次完成；大文件的 200 或续传时的 200 不能当作剩余字节。
    const n = length(count)
    if (n === undefined || n > end+1) return issue('unavailable')
    total = n
  } else if (r.status === 416 && !old && start === 0 && /^bytes \*\/0$/.test(r.header('content-range') ?? '')) {
    total = 0
  } else return issue('unavailable')
  if (total > max || (old && total !== old.total)) return issue('unavailable')
  return {schema: 1, source, etag, total}
}
/** data 后附 SHA-256；只将完整并校验过的块交付为文件。不向日志写 URL、文件内容或用户键。 */
type Digest = (data:Uint8Array)=>Uint8Array
function seal(data: Uint8Array, sha256:Digest): Uint8Array {
  const out = new Uint8Array(data.byteLength + 32)
  out.set(data); out.set(sha256(data), data.byteLength); return out
}
function unseal(data: Uint8Array, expected: number, sha256:Digest): Uint8Array {
  if (data.length !== expected + 32) return issue('execution_failed')
  const body = data.subarray(0, expected), digest = sha256(body)
  if (digest.some((v,i) => v !== data[expected+i])) return issue('execution_failed')
  return body
}
/** 采用可逆的 UTF-16 码元序列作为标准摘要的输入，无需微信全局 TextEncoder。 */
function identifier(value:string,sha256:Digest):string {
  const bytes=new Uint8Array(value.length*2)
  for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);bytes[i*2]=c>>>8;bytes[i*2+1]=c&255}
  return Array.from(sha256(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}
export function createDurableDownload(url: string, config: ResumableOptions, host: DurableHost): ResumeDownload {
  const max = config.maxBytes ?? 268435456, key = config.resumeKey
  const valid = typeof key === 'string' && /^[a-z0-9._:-]{1,128}$/i.test(key) && typeof url === 'string' &&
    url.length <= 16384 && /^https:\/\/[^/?#\s@\\]+(?:[/?][^\s#\\]*)?$/i.test(url) && !/[\x00-\x1f\x7f]/.test(url) &&
    Number.isSafeInteger(max) && max > 0 && max <= 4294967296
  let state: ResumeState = 'idle', received = 0, total: number | undefined, complete: MobileFile | undefined
  let flight: Promise<Result<Success>> | undefined, stop: (() => void) | undefined, clearing = false
  const fail = <T>(e: unknown): Result<T> => {
    const reason = e instanceof ResumeIssue ? e.reason : 'execution_failed'
    return capabilityFailure('download.resume', host.platform, reason, messages[reason])
  }
  async function runLocked<T>(work: (store: JobStore,sha256:Digest,source:string) => Promise<T>) {
    if (!valid) return issue('unavailable')
    if (!host.withStore || !host.fetchRange) return issue('unsupported')
    // 在任何异步模块加载前占用当前进程中的任务键；不会因加载期间交错而放行重复请求。
    const pendingKey=key!
    if (active.has(pendingKey)) return issue('unavailable')
    active.add(pendingKey)
    try {
      // 普通会话下载不加载持久化专用依赖；仅在 resume/discard 使用完整 SHA-256。
      // WeChat 由 webpack 打包，eager 防止生成需浏览器动态加载的异步 chunk。
      const module = await import(/* webpackMode: "eager" */ '@noble/hashes/sha2.js').catch(() => undefined)
      if (!module || typeof module.sha256 !== 'function') return issue('unsupported')
      const sha256:Digest=module.sha256
      const id=identifier('sindremobile.download.1:'+pendingKey,sha256),source=identifier(url,sha256)
      return await host.withStore(id,store=>work(store,sha256,source))
    } finally {active.delete(pendingKey)}
  }
  async function run(options: TransferOptions): Promise<Result<Success>> {
    const timeout = options.timeout ?? 60000
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647 || state === 'discarded') return fail(new ResumeIssue('unavailable'))
    if (options.signal?.aborted) return fail(new ResumeIssue('cancelled'))
    if (complete && total !== undefined) return {ok: true, value: {done:true, received, total, file: complete}}
    let stopped: Reason | undefined, cancelCurrent: (() => void) | undefined
    const cancel = (reason: Reason) => {stopped ??= reason; cancelCurrent?.()}
    const onAbort = () => cancel('cancelled')
    const abort: AbortLink = {bind(f) {cancelCurrent = f; if (stopped) f?.()}, check() {if (stopped) issue(stopped)}}
    const timer = setTimeout(() => cancel('unavailable'), timeout)
    stop = onAbort; options.signal?.addEventListener('abort', onAbort, {once:true})
    try {
      return await runLocked(async (store,sha256,source) => {
        state = 'downloading'; received = 0; total = undefined; abort.check()
        let record = checkedHeader(await store.header(), source, max), index = 0
        if (record) {
          total = record.total
          while (received < total) {
            const bytes = Math.min(blockBytes, total-received), saved = await store.size(index)
            if (saved === undefined) break
            if (saved !== bytes+32) return issue('execution_failed')
            received += bytes; index++; abort.check()
          }
        }
        while (!record || received < record.total) {
          abort.check()
          const end = Math.min(received+blockBytes-1, (record?.total ?? max)-1)
          const response = await host.fetchRange!(url, received, end, record?.etag, abort)
          try {
            abort.check()
            const next = checkResponse(response, received, end, record, max, source)
            const n = Math.min(blockBytes, next.total-received)
            const data = response.status === 416 ? new Uint8Array() : await response.bytes(n)
            if (data.length !== n) return issue('execution_failed')
            abort.check()
            if (!record) {await store.init(next); record = next; total = next.total}
            if (n) {await store.put(index++, seal(data,sha256)); received += n}
            options.onProgress?.({loaded:received, total, percent:total ? 100*received/total : 100})
          } finally {try {await response.close()} finally {abort.bind(undefined)}}
        }
        abort.check()
        const expected = record.total
        async function* parts() {
          for (let pos=0,i=0; pos<expected; i++) {
            abort.check(); const n = Math.min(blockBytes,expected-pos)
            yield unseal(await store.read(i),n,sha256); pos += n
          }
          abort.check()
        }
        const file = await store.deliver(downloadName(url),expected,parts())
        // 一旦完整业务文件交付，不以恰好随后到达的取消信号伪报失败。
        complete = file; state = 'completed'; return {ok:true as const,value:{done:true,received,total:expected,file}}
      })
    } catch (e) {
      state = received ? 'paused' : 'idle'; return fail(stopped ? new ResumeIssue(stopped) : e)
    } finally {clearTimeout(timer); options.signal?.removeEventListener('abort',onAbort); stop = undefined}
  }
  return {
    getStatus: () => ({state,received,total}),
    resume(options={}) {
      if (clearing || flight) return Promise.resolve(fail(new ResumeIssue('unavailable')))
      flight = run(options).finally(() => {flight=undefined}); return flight
    },
    pause: () => stop?.(),
    async discard() {
      if (clearing) return fail(new ResumeIssue('unavailable'))
      clearing = true
      try {
        stop?.(); if (flight) await flight
        await runLocked(async (store,_sha256,source) => {
          // 仅清理显式指定的任务；不能用一个旧地址删除同名新任务。损坏记录本身允许显式清除。
          let raw: Partial<Header> | undefined
          try {raw = await store.header() as Partial<Header> | undefined} catch(e) {if (!(e instanceof SyntaxError)) throw e}
          if (raw?.source && raw.source !== source) issue('unavailable')
          await store.clear()
        })
        state='discarded'; received=0; total=undefined; complete=undefined
        return {ok:true,value:undefined}
      } catch (e) {return fail(e)} finally {clearing=false}
    }
  }
}

/** Web/Expo 复用标准 fetch；拒绝重定向、发凭据、无界读入及错误的 Range 返回。 */
export function fetchRanges(fetcher: typeof fetch): RangeFetch {
  return async (url, start, end, etag, abort) => {
    const ctl = new AbortController(); abort.bind(() => ctl.abort())
    const headers: Record<string,string> = {Range:'bytes='+start+'-'+end}
    if (etag !== undefined) headers['If-Range'] = etag
    const r = await fetcher(url, {method:'GET',headers,signal:ctl.signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
    if (r.redirected) {await r.body?.cancel(); return issue('unavailable')}
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    return {status:r.status, header:k=>r.headers.get(k),
      async bytes(expected) {
        if (!r.body) {if (expected === 0) return new Uint8Array(); return issue('execution_failed')}
        reader = r.body.getReader(); const buffer = new Uint8Array(expected); let count=0
        for (;;) {const z=await reader.read(); abort.check(); if(z.done) break
          if (z.value.length > expected-count) return issue('execution_failed')
          buffer.set(z.value,count); count+=z.value.length
        }
        if(count!==expected) return issue('execution_failed'); return buffer
      },
      async close() {try {if(reader) {await reader.cancel(); reader.releaseLock()} else await r.body?.cancel()} catch { /* 断开流已关闭。 */ }}
    }
  }
}
