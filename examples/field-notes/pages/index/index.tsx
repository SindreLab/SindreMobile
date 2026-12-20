import { useState } from 'react'
import { Action, camera, Entry, Group, ManualInput, Screen, useRemote } from 'sindremobile'

type Revision = { sha: string; commit: { message: string } }
const endpoint = 'https://api.github.com/repos/SindreYang/SindreMobile/commits?per_page=3'

function revisions(raw: unknown): Revision[] {
  if (!Array.isArray(raw) || !raw.every(row =>
    row && typeof row.sha === 'string' && typeof row.commit?.message === 'string')) {
    throw new Error('项目动态格式异常')
  }
  return raw
}

export default function FieldNotes() {
  const { data, error, busy, reload } = useRemote(endpoint, revisions)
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
  return <Screen title="项目手记" caption="看最近的更新，随手记下一个编号。">
    <Group title="最近更新">
      {data?.map(row => <Entry key={row.sha} title={row.commit.message.split('\n')[0]} note={row.sha.slice(0, 7)} />)}
      {!data?.length && <Entry title={busy ? '正在获取更新…' : error ? '暂时没有新内容' : '还没有提交记录'} />}
      {error && <Entry title={error} />}
      <Action busy={busy} onPress={reload}>{busy ? '正在刷新…' : error ? '重试' : '刷新更新'}</Action>
    </Group>
    <Group title="采集编号">
      <ManualInput value={code} onChange={setCode} label="可扫码，也可手动输入" />
      {notice && <Entry title={notice} />}
      <Action busy={scanning} secondary onPress={scan}>{scanning ? '正在扫码…' : '扫码填入'}</Action>
    </Group>
  </Screen>
}
