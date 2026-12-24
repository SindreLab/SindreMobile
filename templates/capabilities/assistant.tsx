import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, ManualInput, Screen } from 'sindremobile/ui'
import { configuredDesk, type Desk } from './adapter'
import { Password } from './parts'

/** 只发用户明确键入的文字。不会读剪贴板、附件、系统指令或此前的会话。 */
export default function Assistant() {
  const desk = useRef<Desk | null>(null),
    active = useRef<AbortController | null>(null),
    alive = useRef(true),
    working = useRef(false)
  const [code, setCode] = useState(''),
    [signed, setSigned] = useState(false),
    [prompt, setPrompt] = useState(''),
    [reply, setReply] = useState(''),
    [note, setNote] = useState('尚未向模型发送文字。'),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      active.current?.abort()
      if (desk.current) void desk.current.logout().catch(() => {})
    }
  }, [])
  async function run(fn: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      if (alive.current)
        setNote(
          e && typeof e === 'object' && 'status' in e && e.status === 503
            ? '本机工作区未启用模型。请联系服务维护者；未生成答复。'
            : '请求未完成；请检查授权、本地模型与网络。',
        )
    } finally {
      working.current = false
      if (alive.current) setBusy(false)
    }
  }
  async function login() {
    const api = configuredDesk()
    await api.login(code)
    if (!alive.current) {
      await api.logout()
      return
    }
    desk.current = api
    setCode('')
    setSigned(true)
    setNote('已登录；只有点击发送才请求生成。')
  }
  async function ask() {
    if (!desk.current || !prompt.trim()) return
    active.current?.abort()
    const c = new AbortController()
    active.current = c
    setReply('')
    setNote('等待工作区模型…')
    try {
      const answer = await desk.current.ask(prompt, c.signal)
      if (alive.current && !c.signal.aborted) {
        setReply(answer)
        setNote('模型已经回复。')
      }
    } finally {
      if (active.current === c) active.current = null
    }
  }
  async function logout() {
    const api = desk.current
    desk.current = null
    try {
      await api?.logout()
    } finally {
      if (alive.current) {
        setSigned(false)
        setPrompt('')
        setReply('')
        setNote('本次页面会话已清除。')
      }
    }
  }
  return (
    <Screen
      title="工作区助手"
      caption="向自己的工作区模型发送一个问题。不使用演示答复，不把附件或历史自动发送给模型。"
    >
      {!signed ? (
        <Group title="登录工作区">
          <Password value={code} onChange={setCode} />
          <Action busy={busy || !code.trim()} onPress={() => void run(login)}>
            登录
          </Action>
        </Group>
      ) : (
        <>
          <Group title="提问">
            <ManualInput label="问题" value={prompt} onChange={setPrompt} />
            <Action busy={busy || !prompt.trim()} onPress={() => void run(ask)}>
              发送给工作区模型
            </Action>
            {busy && (
              <Action secondary onPress={() => active.current?.abort()}>
                取消等待
              </Action>
            )}
          </Group>
          {reply && (
            <Group title="模型回复">
              <Entry title={reply} />
            </Group>
          )}
          <Action secondary busy={busy} onPress={() => void run(logout)}>
            退出并清空
          </Action>
        </>
      )}
      <Entry tone="info" title={note} />
    </Screen>
  )
}
