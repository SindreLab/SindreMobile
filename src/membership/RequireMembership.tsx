import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { createMembership } from './index'
type Access = Pick<ReturnType<typeof createMembership>, 'hasAccess' | 'subscribe' | 'getRevision'>
type Props = {
  membership: Access
  feature: string
  children: ReactNode
  loading?: ReactNode
  denied?: ReactNode
  error?: ReactNode
}
/** 只控制展示，不负责服务端鉴权。换账号、换功能或 invalidate 后立即隐藏已授权的旧视图。 */
export function RequireMembership({ membership, feature, children, loading, denied, error }: Props) {
  const revision = useSyncExternalStore(
    membership.subscribe,
    membership.getRevision,
    membership.getRevision,
  )
  const [last, setLast] = useState<{
    access: Access
    feature: string
    revision: number
    outcome: 'allow' | 'deny' | 'error'
  } | null>(null)
  useEffect(() => {
    let live = true
    const ctrl = typeof AbortController === 'function' ? new AbortController() : undefined
    Promise.resolve()
      .then(() => membership.hasAccess(feature, ctrl?.signal))
      .then(
        (ok) => {
          if (live) setLast({ access: membership, feature, revision, outcome: ok ? 'allow' : 'deny' })
        },
        () => {
          if (live) setLast({ access: membership, feature, revision, outcome: 'error' })
        },
      )
    return () => {
      live = false
      ctrl?.abort()
    }
  }, [membership, feature, revision])
  const result =
    last?.access === membership && last.feature === feature && last.revision === revision
      ? last.outcome
      : undefined
  return (
    <>
      {result === 'allow' ? children : result === 'deny' ? denied : result === 'error' ? error : loading}
    </>
  )
}
