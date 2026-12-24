import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, ManualInput, Screen } from 'sindremobile/ui'
import { nearby } from 'sindremobile/connect'
import { file } from 'sindremobile/storage/file'
import { LongText } from './LongText'
import { selectedBytes, saveSelected } from './selected'
import { initialFiles } from './view'
type Reply<T> = { ok: true; value: T } | { ok: false; message: string }
type Meta = { name: string; size: number }
type Item = { name: string; bytes: Uint8Array }
type Options = {
  invite?: string
  signal: AbortSignal
  exchange: (value: string, role: 'invite' | 'reply', signal: AbortSignal) => Promise<string | void>
  confirm: (v: { code: string }, s: AbortSignal) => Promise<boolean>
  onText: (v: string) => void
  acceptFile: (v: Meta) => Promise<boolean>
  onFile: (v: Item) => void
  onClose: () => void
}
type Peer = {
  close(): void
  sendText(text: string): Promise<Reply<void>>
  sendFile(
    value: Item,
    opts: { confirm: (v: Meta) => Promise<boolean>; onProgress: (n: number, total: number) => void },
  ): Promise<Reply<void>>
}
type Chat = (opts: Options) => Promise<Reply<Peer>>
type Step = { kind: 'exchange' | 'show' | 'confirm'; title: string; local?: string }
/** 一份 UI 同时复用真实 nearby 会话和双端确认。旧 SDK 公开显示缺项，不使用分享完成事件或时间延迟模拟收件。 */
export default function NearbyPage() {
  const [state, setState] = useState<'start' | 'pairing' | 'online'>('start'),
    [invite, setInvite] = useState(''),
    [typed, setTyped] = useState(''),
    [answer, setAnswer] = useState(''),
    [step, setStep] = useState<Step | null>(null),
    [files, setFiles] = useState(initialFiles),
    [sending, setSending] = useState(false)
  const [note, setNote] = useState('只与当面选择的同伴交换。邀请和文件不会自动传给任何服务器。'),
    [rows, setRows] = useState<string[]>([]),
    [received, setReceived] = useState<Item | null>(null)
  const alive = useRef(true),
    ctrl = useRef<AbortController | null>(null),
    peer = useRef<Peer | null>(null),
    hold = useRef<((v: string | boolean) => void) | null>(null),
    busy = useRef(false),
    serial = useRef(0)
  const output = (s: string) => {
    if (alive.current) setNote(s)
  }
  function clean() {
    serial.current++
    ctrl.current?.abort()
    ctrl.current = null
    hold.current?.(false)
    const session = peer.current
    peer.current = null
    session?.close()
    busy.current = false
    if (alive.current) {
      setStep(null)
      setInvite('')
      setAnswer('')
      setTyped('')
      setState('start')
      setReceived(null)
      setRows([])
      setSending(false)
    }
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      clean()
    }
  }, [])
  function wait(spec: Step, s?: AbortSignal): Promise<string | boolean> {
    if (!alive.current || hold.current || s?.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      let finished = false
      const abort = () => done(false)
      const done = (v: string | boolean) => {
        if (finished) return
        finished = true
        s?.removeEventListener('abort', abort)
        if (hold.current === done) {
          hold.current = null
          if (alive.current) {
            setStep(null)
            setAnswer('')
          }
        }
        resolve(v)
      }
      hold.current = done
      s?.addEventListener('abort', abort, { once: true })
      setAnswer('')
      setStep(spec)
    })
  }
  function add(s: string) {
    if (alive.current) setRows((r) => [...r.slice(-19), s])
  }
  async function start(join: boolean) {
    if (ctrl.current || peer.current) return
    const api = nearby as typeof nearby & { chat?: Chat }
    if (typeof api.chat !== 'function') {
      output('当前 SDK 未集成 nearby.chat；请使用包含当面直连模块的版本。')
      return
    }
    const c = new AbortController(),
      generation = ++serial.current
    ctrl.current = c
    setState('pairing')
    output('正在准备本次邀请。')
    const current = () => alive.current && !c.signal.aborted && serial.current === generation
    try {
      const r = await api.chat({
        signal: c.signal,
        invite: join ? invite.trim() : undefined,
        exchange: async (local, role, s) => {
          if (!current()) throw Error('已取消')
          const mine = role === 'invite'
          const result = await wait(
            {
              kind: mine ? 'exchange' : 'show',
              title: mine ? '当面交付邀请，再粘贴对端答复。' : '当面把答复交给发起方。',
              local,
            },
            s,
          )
          if (result === false) throw Error('已取消')
          return mine && typeof result === 'string' ? result : undefined
        },
        confirm: async ({ code }, s) =>
          current() && (await wait({ kind: 'confirm', title: '请与对端当面核对：' + code }, s)) === true,
        onText: (text) => {
          if (!current()) throw Error('已离开')
          add('对方：' + text)
        },
        acceptFile: async (m) =>
          current() &&
          (await wait(
            {
              kind: 'confirm',
              title: '接收「' + m.name + '」？ ' + m.size + ' 字节。收到后不会自动打开。',
            },
            c.signal,
          )) === true,
        onFile: (item) => {
          if (!current()) throw Error('已离开')
          setReceived(item)
          output('已收至本页内存，尚未另存。')
        },
        onClose: () => {
          if (current()) {
            clean()
            output('会话已关闭，临时内容已清除。')
          }
        },
      })
      if (!current()) {
        if (r.ok) r.value.close()
        return
      }
      if (!r.ok) {
        clean()
        output(r.message)
        return
      }
      peer.current = r.value
      setState('online')
      setInvite('')
      setAnswer('')
      output('双方已核对并同意，直连会话就绪。')
    } catch {
      if (current()) {
        clean()
        output('没有建立会话。可重新发起，本次未确认送达。')
      }
    }
  }
  async function send(action: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setSending(true)
    const gen = serial.current
    try {
      await action()
    } catch (e) {
      if (gen === serial.current) output(e instanceof Error ? e.message : '发送未完成。')
    } finally {
      if (gen === serial.current) {
        busy.current = false
        if (alive.current) setSending(false)
      }
    }
  }
  async function text() {
    const p = peer.current,
      v = typed.trim()
    if (!p || !v) return
    const r = await p.sendText(v)
    if (p !== peer.current) return
    if (r.ok) {
      add('我：' + v)
      setTyped('')
      output('对端应用已确认收到文字，不等于已读。')
    } else output(r.message)
  }
  async function sendFile() {
    const p = peer.current
    if (!p) return
    const picked = await file.pick()
    if (p !== peer.current) return
    if (!picked.ok) {
      output(picked.message)
      return
    }
    const bytes = await selectedBytes(picked.value)
    if (p !== peer.current) return
    const r = await p.sendFile(
      { name: picked.value.name, bytes },
      {
        confirm: async (m) =>
          (await wait(
            { kind: 'confirm', title: '发送「' + m.name + '」给当前同伴？ ' + m.size + ' 字节。' },
            ctrl.current?.signal,
          )) === true,
        onProgress: (n, total) => {
          if (p === peer.current) output('传送 ' + n + ' / ' + total + ' 字节。')
        },
      },
    )
    if (p === peer.current) output(r.ok ? '对端应用确认收到文件，不代表已经保存到磁盘。' : r.message)
  }
  return (
    <Screen
      title={initialFiles ? '当面传文件' : '当面聊天'}
      caption="双方独立确认，消息和文件仅在这次会话里保留。"
    >
      {state === 'start' && (
        <>
          <Group title="由我发起">
            <Action onPress={() => void start(false)}>生成本次邀请</Action>
          </Group>
          <Group title="加入对方会话">
            <LongText label="对端邀请" value={invite} edit={setInvite} />
            <Action secondary busy={!invite.trim()} onPress={() => void start(true)}>
              使用这个邀请
            </Action>
          </Group>
        </>
      )}
      {step && (
        <Group title={step.title}>
          {step.local && <LongText label="本次信令（仅与选定同伴交换）" value={step.local} />}
          {step.kind === 'exchange' && <LongText label="对端答复" value={answer} edit={setAnswer} />}
          <Action
            busy={step.kind === 'exchange' && !answer.trim()}
            onPress={() => hold.current?.(step.kind === 'exchange' ? answer.trim() : true)}
          >
            {step.kind === 'exchange'
              ? '提交对端答复'
              : step.kind === 'show'
                ? '我已交给对端'
                : '确认本次操作'}
          </Action>
          <Action secondary onPress={() => hold.current?.(false)}>
            拒绝
          </Action>
        </Group>
      )}
      {state === 'online' && (
        <>
          <Group title="当前会话">
            <Action secondary onPress={() => setFiles(!files)}>
              {files ? '切换文字' : '切换文件'}
            </Action>
            {files ? (
              <Action busy={sending || !!step} onPress={() => void send(sendFile)}>
                选择文件
              </Action>
            ) : (
              <>
                <ManualInput label="消息" value={typed} onChange={setTyped} />
                <Action busy={sending || !typed.trim()} onPress={() => void send(text)}>
                  发送文字
                </Action>
              </>
            )}
          </Group>
          {received && (
            <Group title="最新收到的文件">
              <Entry title={received.name} note={received.bytes.length + ' 字节，仅本页内存'} />
              <Action
                secondary
                onPress={() =>
                  void saveSelected(received.name, received.bytes)
                    .then(output)
                    .catch(() => output('未导出；本页仍保留文件。'))
                }
              >
                另存到本机
              </Action>
            </Group>
          )}
          {!!rows.length && (
            <Group title="本次文字" variant="list">
              {rows.map((s, i) => (
                <Entry key={i} title={s} />
              ))}
            </Group>
          )}
        </>
      )}
      {state !== 'start' && (
        <Action
          secondary
          onPress={() => {
            clean()
            output('已结束等待或关闭会话。')
          }}
        >
          {state === 'pairing' ? '取消连接' : '断开并清除会话'}
        </Action>
      )}
      <Entry title={note} tone="info" />
    </Screen>
  )
}
