import { storage as deviceStorage, type StorageValue } from 'sindremobile/storage'
import type { Result } from '../platform/capability.ts'

export type DraftSnapshot<T> = { revision: number; value: T }
export type DraftState<T> = { schema: 1; dirty: boolean } & DraftSnapshot<T>
export type DraftGateway<T> = {
  read(): Promise<DraftSnapshot<T>>
  /** 服务端必须原子比较 revision：版本不符返回当前值，绝不能覆盖别人的写入。 */
  write(value: T, revision: number): Promise<{ status: 'saved' | 'conflict'; snapshot: DraftSnapshot<T> }>
}
type Store = { get(key: string): Promise<Result<StorageValue | undefined>>; set(key: string, value: StorageValue): Promise<Result<unknown>> }
type Step<T> = { status: 'clean' | 'pending'; draft: DraftState<T> } | { status: 'conflict'; draft: DraftState<T>; remote: DraftSnapshot<T> }
const lanes = new WeakMap<object, Map<string, Promise<unknown>>>()

/** 一个已知文档一份本机草稿。普通启动、重连、读取和编辑均不产生写网络请求。
 * 例：const note = createDraft('workshop.checklist', '', v => typeof v === 'string'); await note.save('通过')。
 * 磁盘只存本应用允许离线的非敏感数据；同一账号/文档使用私有的 scope。跨标签页需宿主提供独占写入。
 */
export function createDraft<T extends StorageValue>(scope: string, initial: T, valid: (v: unknown) => v is T, store: Store = deviceStorage) {
  if (!/^[a-zA-Z0-9._-]{1,140}$/.test(scope) || !valid(initial)) throw TypeError('草稿名称或初始值无效。')
  const key = 'draft.v1.' + scope
  const queue = lanes.get(store) ?? new Map<string, Promise<unknown>>()
  lanes.set(store, queue)
  function serial<R>(op: () => Promise<R>): Promise<R> {
    const running = (queue.get(key) ?? Promise.resolve()).then(op, op)
    queue.set(key, running)
    const release = () => { if (queue.get(key) === running) queue.delete(key) }
    running.then(release, release); return running
  }
  const unpack = <R,>(r: Result<R>): R => { if (!r.ok) throw Error(r.message); return r.value }
  function checked(value: unknown): DraftSnapshot<T> {
    if (!value || typeof value !== 'object' || !('revision' in value) || typeof value.revision !== 'number' ||
      !Number.isSafeInteger(value.revision) || value.revision < 0 || !('value' in value) || !valid(value.value)) throw Error('版本或数据无效，保留原草稿。')
    return { revision: value.revision, value: value.value }
  }
  async function read(): Promise<DraftState<T>> {
    const value=unpack(await store.get(key))
    if (value === undefined) return { schema: 1, dirty: false, revision: 0, value: initial }
    if (!value || typeof value!=='object' || !('schema' in value) || value.schema!==1 || !('dirty' in value) || typeof value.dirty!=='boolean') throw Error('本机草稿无法读取，没有覆盖它。')
    return { schema: 1, dirty: value.dirty, ...checked(value) }
  }
  async function put(data: DraftSnapshot<T>, dirty: boolean): Promise<DraftState<T>> {
    const draft={ schema: 1 as const, dirty, ...checked(data) }
    unpack(await store.set(key, draft)); return draft
  }
  return {
    read: () => serial(read),
    save: (value: T) => serial(async () => {
      const current=await read(); return put({ value, revision: current.revision }, true)
    }),
    /** 查询不会隐式丢弃未传草稿。失败会保留旧数据并透出错误；不会缓存鉴权结果。 */
    refresh: (api: Pick<DraftGateway<T>, 'read'>): Promise<Step<T>> => serial(async () => {
      const draft=await read(), remote=checked(await api.read())
      if (remote.revision < draft.revision) throw Error('服务端版本回退，没有覆盖草稿。')
      if (draft.dirty) return remote.revision === draft.revision ? {status:'pending',draft} : {status:'conflict',draft,remote}
      return {status:'clean', draft: await put(remote, false)}
    }),
    /** 仅明确确认时发送。该 API 不适用于扣款、支付、下单或无版本约束的动作。 */
    sync: (api: Pick<DraftGateway<T>, 'write'>): Promise<Step<T>> => serial(async () => {
      const draft=await read()
      if (!draft.dirty) return {status:'clean',draft}
      const result=await api.write(draft.value,draft.revision), remote=checked(result.snapshot)
      if (result.status==='conflict' && remote.revision>draft.revision) return {status:'conflict',draft,remote}
      if (result.status!=='saved' || remote.revision<=draft.revision) throw Error('未收到有效确认，草稿仍保留。')
      return {status:'clean',draft:await put(remote,false)}
    }),
    /** 用户确认舍弃本机修改后，重新取服务端当前值，避免拿过期冲突快照覆盖。 */
    useRemote: (api: Pick<DraftGateway<T>, 'read'>) => serial(async () => {
      const current=await read(),remote=checked(await api.read())
      if(remote.revision<current.revision)throw Error('服务端版本回退，没有覆盖草稿。')
      return put(remote,false)
    }),
  }
}
