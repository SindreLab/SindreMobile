import { useState } from 'react'
import { Action, camera, Entry, Group, ManualInput, Screen, useRemote } from 'sindremobile'

type Revision = { sha: string; commit: { message: string; committer?: { date?: string } } }
declare const __SINDRE_SAMPLE_FEED__: string

function revisions(raw: unknown): Revision[] {
  if (!Array.isArray(raw) || !raw.every(row =>
    row && typeof row.sha === 'string' && typeof row.commit?.message === 'string')) {
    throw new Error('项目动态格式异常')
  }
  return raw
}

export default function FieldNotes() {
  const { data, error, busy, reload } = useRemote(__SINDRE_SAMPLE_FEED__, revisions)
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [scanning, setScanning] = useState(false)
  async function scan() {
    setScanning(true)
    try {
      const result = await camera.scanQRCode()
      if (result.ok) { setCode(result.value); setNotice('已读入编号。') }
      else setNotice(result.message)
    } finally { setScanning(false) }
  }
  return <Screen title="项目手记">
    <Group title="采集编号">
      <ManualInput value={code} onChange={setCode} />
      <Action busy={scanning} onPress={scan}>{scanning ? '正在扫码…' : '扫码填入'}</Action>
      {notice && <Entry tone="info" title={notice} />}
    </Group>
    <Group title="最近更新" variant="list" action={
      <Action busy={busy} secondary onPress={reload}>{busy ? '正在刷新…' : error ? '重试' : '刷新更新'}</Action>}>
      {data?.map(row => <Entry key={row.sha} title={row.commit.message.split('\n')[0]}
        timestamp={row.commit.committer?.date} note={row.sha.slice(0, 7)} />)}
      {!data?.length && !error && <Entry tone={data ? 'info' : 'loading'} title={data ? '还没有提交记录' : '正在获取更新…'} />}
      {error && <Entry tone="error" title={data?.length ? '刷新失败，仍显示上次的记录。' : error} />}
    </Group>
  </Screen>
}
