import { ContinuousScanHost } from 'sindremobile/hardware/camera/scan-host'
import { useState } from 'react'
import { Action, camera, Entry, Group, image, Screen } from 'sindremobile'
import type { MobileFile, Result } from 'sindremobile'

/** 同一业务页用于 H5、微信和原生。只展示结果，不存储文件、不打开码中的链接。 */
export default function CameraExample() {
  const [message,setMessage]=useState('等待操作')
  const run=async (action:()=>Promise<Result<string|MobileFile>>)=>{
    const r=await action()
    if(!r.ok){setMessage(r.reason+'：'+r.message);return}
    setMessage(typeof r.value==='string' ? r.value : r.value.name+' · '+(r.value.size??'未知')+' B')
  }
  return <Screen title="相机与相册">
    <Group title="读取编号">
    <Action onPress={()=>run(camera.scanQRCode)}>扫二维码</Action>
    <Action secondary onPress={()=>run(camera.scanBarcode)}>扫条码</Action>
    <Action secondary onPress={async () => {
      const r=await camera.scanContinuous(value=>setMessage(value))
      setMessage(r.ok ? '已扫描 '+r.value.count+' 个' : r.reason+'：'+r.message)
    }}>连续扫码</Action>
    </Group>
    <ContinuousScanHost />
    <Group title="采集影像">
    <Action onPress={()=>run(camera.takePhoto)}>拍照</Action>
    <Action secondary onPress={()=>run(()=>camera.recordVideo({maxSeconds:10}))}>录像</Action>
    <Action secondary onPress={()=>run(image.pick)}>选择图片</Action>
    </Group>
    <Entry tone="info" title={message}/>
  </Screen>
}
