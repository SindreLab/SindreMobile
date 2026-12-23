// 仅用于集中验收的独立消费页面：不进入默认业务示例或发布包。
import { useRef, useState } from 'react'
import { Button, Text, View } from '@tarojs/components'
import { file, http, TransferError, HttpError, type MobileFile, type TransferTask } from 'sindremobile'

export default function FileConsumer() {
  const [status, show] = useState('ready')
  const [progress, setProgress] = useState('')
  const asset = useRef<MobileFile>()
  const pending = useRef<TransferTask<MobileFile>>()
  const url = (name: string) => (typeof location === 'undefined' ? 'https://example.invalid' : location.origin) + '/fixture/' + name
  const report = (err: unknown) => show(err instanceof TransferError ? err.reason : err instanceof HttpError ? 'http:' + err.status : 'unexpected')
  return <View>
    <Button id="pick" onClick={async () => {
      const r = await file.pick()
      if (!r.ok) { show(r.reason); return }
      asset.current = r.value; show('picked:' + r.value.name + ':' + r.value.size)
    }}>选择</Button>
    <Button id="upload" onClick={async () => {
      if (!asset.current) return
      try { show(await http.upload(url('upload'), { file: asset.current, field: 'asset', idempotencyKey: 'file-qa-01', form: { group: 'qa' },
        onProgress: ({ loaded }) => setProgress('up:' + loaded) })) } catch (err) { report(err) }
    }}>上传</Button>
    <Button id="download" onClick={async () => {
      try {
        const item = await http.download(url('sample.bin'), { onProgress: ({ loaded }) => setProgress('down:' + loaded) })
        show(item.blob ? Array.from(new Uint8Array(await item.blob.arrayBuffer())).join(',') : 'temporary-file')
      } catch (err) { report(err) }
    }}>下载</Button>
    <Button id="failed" onClick={async () => { try { await http.download(url('503')) } catch (err) { report(err) } }}>服务不可用</Button>
    <Button id="slow" onClick={async () => {
      const t = http.download(url('slow')); pending.current = t; show('pending')
      try { await t } catch (err) { report(err) }
    }}>慢请求</Button>
    <Button id="cancel" onClick={() => pending.current?.cancel()}>取消</Button>
    <Button id="timeout" onClick={async () => {
      try { await http.download(url('slow'), { timeout: 100 }) } catch (err) { report(err) }
    }}>超时</Button>
    <Text id="status">{status}</Text><Text id="progress">{progress}</Text>
  </View>
}
