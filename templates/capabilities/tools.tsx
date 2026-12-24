import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Action, Entry, Group, ManualInput, Screen } from 'sindremobile/ui'
import { clipboard } from 'sindremobile/system/actions'
import { createRouter, RouteHost, AppErrorBoundary, logger } from 'sindremobile/app'
import { createI18n } from 'sindremobile/i18n'
import { createState } from 'sindremobile/state'
import { useStore } from 'sindremobile/state/react'
import { displayLength } from './length'

const words = {
  zh: {
    title: '长度换算',
    caption: '1 英寸等于 25.4 毫米；结果最多保留六位小数。',
    input: '输入',
    mm: '长度（毫米）',
    inch: '长度（英寸）',
    flip: '切换换算方向',
    value: '换算结果',
    invalid: '请输入有效的十进制数',
    local: '仅在本机计算。',
    copy: '复制结果',
    copied: '已复制结果。',
    copyFailed: '未能复制；可以手动选择结果。',
    save: '记入本次记录',
    saved: '已加入本次计算记录。',
    desk: '工作台',
    view: '查看计算记录',
    history: '本次计算记录',
    memory: '只保留在本次工作台，离开后清空。',
    recent: '最近 16 项',
    empty: '本次没有记录',
    back: '返回换算',
  },
  en: {
    title: 'Length conversion',
    caption: '1 inch equals 25.4 millimetres. Results show up to six decimal places.',
    input: 'Input',
    mm: 'Length (mm)',
    inch: 'Length (in)',
    flip: 'Swap direction',
    value: 'Result',
    invalid: 'Enter a decimal number',
    local: 'Calculated on this device.',
    copy: 'Copy result',
    copied: 'Result copied.',
    copyFailed: 'Could not copy. Select the result to copy it manually.',
    save: 'Save to history',
    saved: 'Added to this session.',
    desk: 'Workspace',
    view: 'View history',
    history: 'This session',
    memory: 'History stays in this workspace and is cleared when you leave.',
    recent: 'Last 16 entries',
    empty: 'No entries in this session',
    back: 'Back to converter',
  },
}
function Workspace() {
  const [text, setText] = useState('25.4'),
    [reverse, setReverse] = useState(false),
    [note, setNote] = useState('')
  const r = useMemo(() => createRouter({ home: '/measure', history: '/measure/history' }, 'home'), [])
  const lang = useMemo(() => createI18n(words, 'zh-CN', 'zh'), [])
  const store = useMemo(() => createState<readonly string[]>([]), []),
    history = useStore(store)
  useSyncExternalStore(lang.subscribe, lang.getVersion, lang.getVersion)
  const t = lang.t
  useEffect(() => {
    logger.info('app.ready')
    return () => {
      store.set([])
    }
  }, [store])
  const result = displayLength(text, reverse ? 'in' : 'mm'),
    ok = result !== ''
  return (
    <RouteHost
      router={r}
      screens={{
        home: () => (
          <Screen title={t('title')} caption={t('caption')}>
            <Group title={t('input')}>
              <ManualInput
                value={text}
                onChange={(v) => {
                  setText(v)
                  setNote('')
                }}
                label={t(reverse ? 'inch' : 'mm')}
              />
              <Action
                secondary
                onPress={() => {
                  setReverse((x) => !x)
                  setNote('')
                }}
              >
                {t('flip')}
              </Action>
            </Group>
            <Group title={t('value')}>
              <Entry title={result || t('invalid')} note={t('local')} />
              <Action
                busy={!ok}
                onPress={() =>
                  void clipboard.copy(result).then((v) => setNote(v.ok ? 'copied' : 'copyFailed'))
                }
              >
                {t('copy')}
              </Action>
              <Action
                secondary
                busy={!ok}
                onPress={() => {
                  const sample = text.trim() + (reverse ? ' in' : ' mm') + ' → ' + result
                  store.set((old) => [...old.slice(-15), sample])
                  setNote('saved')
                }}
              >
                {t('save')}
              </Action>
            </Group>
            <Group title={t('desk')}>
              <Action
                secondary
                onPress={() => {
                  void r.push('history')
                }}
              >
                {t('view')}
              </Action>
              <Action
                secondary
                onPress={() => lang.setLanguage(lang.getLanguage() === 'en' ? 'zh-CN' : 'en')}
              >
                中文 / EN
              </Action>
            </Group>
            {note && <Entry tone="info" title={t(note)} />}
          </Screen>
        ),
        history: () => (
          <Screen title={t('history')} caption={t('memory')}>
            <Group title={t('recent')} variant="list">
              {history.length ? (
                history.map((row, i) => <Entry key={i} title={row} />)
              ) : (
                <Entry title={t('empty')} />
              )}
            </Group>
            <Action
              onPress={() => {
                void r.back()
              }}
            >
              {t('back')}
            </Action>
          </Screen>
        ),
      }}
    />
  )
}
export default function MeasureTools() {
  return (
    <AppErrorBoundary
      fallback={(retry) => (
        <Screen title="页面暂时无法显示 / Could not display page">
          <Action onPress={retry}>重试 / Try again</Action>
        </Screen>
      )}
    >
      <Workspace />
    </AppErrorBoundary>
  )
}
