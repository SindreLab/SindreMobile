import type { PropsWithChildren, ReactNode } from 'react'

type WithTitle = PropsWithChildren<{ title: string }>
export type ScreenProps = WithTitle & { caption?: string; brand?: string }
export type GroupProps = WithTitle & { action?: ReactNode; variant?: 'panel' | 'list' }
export type EntryProps = { title: string; note?: string; timestamp?: string; tone?: 'info' | 'loading' | 'error' }
export type ActionProps = PropsWithChildren<{ onPress: () => void; busy?: boolean; secondary?: boolean }>
export type ManualInputProps = { value: string; onChange: (value: string) => void; label?: string }

/** 只接受明确的 UTC 时间戳；非法日期或空值不显示，不补造元数据。 */
export function utcDay(value?: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return
  const date = new Date(value)
  const day = value.slice(0, 10)
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day) return day
}
