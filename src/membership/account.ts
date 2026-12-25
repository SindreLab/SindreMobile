import {createConfirmedActions} from './benefits.ts'
import type {Consent,MemberActionService} from './benefits.ts'
export type Viewer = Readonly<{ id: string; displayName: string }>
export type AccountView = Readonly<{ state: 'anonymous' } | { state: 'authenticated'; user: Viewer }>
export interface AccountService<Credential> {
  /** 由业务宿主处理系统登录/验证码。只返回本账户的短期凭据，绝不通过 URL 或日志传递。 */
  login(credential: Credential, signal?: AbortSignal): Promise<string>
  me(token: string, signal?: AbortSignal): Promise<Viewer>
  revoke(token: string, signal?: AbortSignal): Promise<void>
  register?(form: Credential, signal?: AbortSignal): Promise<void>
  requestReset?(identifier: string, signal?: AbortSignal): Promise<void>
  /** 后台需重新验证账号；准备不删除数据，提交幂等，仅服务端回执可证明删除成功。 */
  deletion?: (token:string)=>MemberActionService<'delete-account'>
  /** 此接口只允许昵称；角色、权益、凭据不能以资料更新方式写入。 */
  updateInfo?(token: string, update: {displayName:string}, signal?:AbortSignal): Promise<void>
}
const signedOut: AccountView = Object.freeze({ state: 'anonymous' })
const validToken = (s: unknown): s is string =>
  typeof s === 'string' && s.length >= 16 && s.length <= 4096 && !/[\u0000-\u0020\u007f]/.test(s)
function viewer(v: Viewer): Viewer {
  if (
    !v ||
    typeof v.id !== 'string' ||
    !/^[a-zA-Z0-9._:-]{1,128}$/.test(v.id) ||
    typeof v.displayName !== 'string' ||
    !v.displayName.trim() ||
    v.displayName.length > 120
  ) {
    throw Error('服务端没有返回有效的用户资料。')
  }
  return Object.freeze({ id: v.id, displayName: v.displayName })
}
/** 每个应用/每个账号单独建实例，不把令牌塞进可订阅快照或普通存储。 */
export function createAccount<Credential>(service: AccountService<Credential>) {
  let generation = 0,
    token = '',
    current = signedOut as AccountView
  let deletions: ReturnType<typeof createConfirmedActions<'delete-account'>> | null = null
  const listeners = new Set<() => void>()
  function set(value: AccountView) {
    current = value
    for (const l of [...listeners])
      try {
        l()
      } catch {
        /* 不让一个界面阻断注销或其他观察者 */
      }
  }
  function clear() {
    deletions?.close(); deletions=null
    ++generation
    token = ''
    set(signedOut)
  }
  async function quietRevoke(t: string) {
    if (!validToken(t)) return
    try {
      await service.revoke(t)
    } catch {
      /* 没有把撤销失败当作服务器确认；会话仍需后端短期有效/撤销政策。 */
    }
  }
  async function login(credential: Credential, signal?: AbortSignal): Promise<Viewer> {
    deletions?.close(); deletions=null
    const rev = ++generation,
      old = token
    token = ''
    set(signedOut)
    if (old) await quietRevoke(old)
    if (signal?.aborted || generation !== rev) throw Error('本次登录已取消。')
    const issued = await service.login(credential, signal)
    if (!validToken(issued)) throw Error('未收到有效会话。')
    try {
      if (signal?.aborted || generation !== rev) throw Error('本次登录已取消。')
      const user = viewer(await service.me(issued, signal))
      if (signal?.aborted || generation !== rev) throw Error('本次登录已取消。')
      token = issued
      set(Object.freeze({ state: 'authenticated', user }))
      return user
    } catch (e) {
      if (issued !== token) await quietRevoke(issued)
      throw e
    }
  }
  async function refresh(signal?: AbortSignal) {
    if (!token) throw Error('请先登录。')
    const t = token,
      rev = generation
    const user = viewer(await service.me(t, signal))
    if (signal?.aborted || rev !== generation || t !== token) throw Error('账号已切换。')
    set(Object.freeze({ state: 'authenticated', user }))
    return user
  }
  /** 先清除本机状态；如果服务端撤销未能确认，返回 false，不假报远端会话已关闭。 */
  async function logout(signal?: AbortSignal) {
    const t = token
    clear()
    if (!t) return { localCleared: true, serverRevoked: false }
    try {
      await service.revoke(t, signal)
      return { localCleared: true, serverRevoked: true }
    } catch {
      return { localCleared: true, serverRevoked: false }
    }
  }
  /** 调用提供方的找回流程，不代表密码已经被更改。 */
  function resetPassword(identifier:string, signal?:AbortSignal) {
    if(!service.requestReset) throw Error('本应用未开放找回账号。')
    if(typeof identifier!=='string'||!identifier.trim()||identifier.length>240) throw Error('请重新输入账号。')
    return service.requestReset(identifier,signal)
  }
  async function updateInfo(update: {displayName:string},signal?:AbortSignal) {
    if(!service.updateInfo) throw Error('本应用未开放资料更新。')
    const t=token, rev=generation
    if(!t || current.state!=='authenticated') throw Error('请先登录。')
    const name=typeof update?.displayName==='string'?update.displayName.trim():''
    if(typeof name!=='string'||!name||name.length>120||/[\u0000-\u001f\u007f]/.test(name)) throw Error('请输入有效显示名。')
    if(signal?.aborted)throw Error('操作已取消。')
    await service.updateInfo(t,{displayName:name},signal)
    if(signal?.aborted||generation!==rev||t!==token) throw Error('账号已切换或操作已取消。')
    return refresh(signal)
  }
  function deletion() {
    if(!token||current.state!=='authenticated')throw Error('请先登录本人账号。')
    if(!service.deletion)throw Error('本应用未配置账户删除服务。')
    return deletions??=createConfirmedActions(current.user.id,service.deletion(token),['delete-account'])
  }
  return {
    /** 只有服务端完成清除后才返回 applied；仅排队时保留 pending，未确认不会删除。 */
    async deleteAccount(ask:Consent<'delete-account'>,signal?:AbortSignal) {
      const rev=generation,action=deletion(),r=await action.act({action:'delete-account',target:null},ask,signal)
      if(rev!==generation)throw Error('账号已切换。')
      if(r.state==='applied')clear()
      return r
    },
    async getDeletionReceipt(ticket:string,signal?:AbortSignal){
      const rev=generation,r=await deletion().getReceipt(ticket,signal)
      if(rev!==generation)throw Error('账号已切换。')
      if(r.state==='applied')clear()
      return r
    },
    getPendingDeletion:()=>deletions?.getPending()?.ticket??null,
    get: () => current,
    subscribe(l: () => void) {
      const cb = () => l()
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    login,
    refresh,
    logout,
    /** 由宿主在授权请求收到 401/撤销通知后调用；临时离线本身不能伪造成功或注销其他账户。 */
    invalidate: clear,
    register(credential: Credential, signal?: AbortSignal) {
      if (!service.register) throw Error('本应用未开放注册。')
      return service.register(credential, signal)
    },
    // resetPassword 表示用户请求提供方找回；requestReset 保留同一语义。
    requestReset: resetPassword,
    resetPassword,
    getInfo: refresh,
    updateInfo,
  }
}
