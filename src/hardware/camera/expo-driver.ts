import { localFile, type CameraDriver } from './access.ts'
import { CameraIssue, type ScanKind } from './scan.ts'

type Permission = { granted:boolean; canAskAgain:boolean }
type Options = {mediaTypes: ('images'|'videos')[]; allowsEditing:false; base64:false; exif:false; videoMaxDuration?:number}
type Asset = {uri:string; type?:string|null; mimeType?:string|null; fileName?:string|null; fileSize?:number|null}
type Selection = {canceled:boolean; assets:Asset[]|null}
export interface ExpoPicker {
  getCameraPermissionsAsync(): Promise<Permission>
  requestCameraPermissionsAsync(): Promise<Permission>
  launchCameraAsync(options:Options): Promise<Selection>
  launchImageLibraryAsync(options:Options): Promise<Selection>
}
export type ScanFrame = {id:number; kind:ScanKind}
export const linearCodes = ['ean13','ean8','upc_e','upc_a','code39','code93','code128','itf14','codabar'] as const

/** 权限、结果及挂载按请求隔离。选择相册不申请整库读取权限，不索取 Base64 或 EXIF 字段。 */
export function createExpoCameraDriver(picker:ExpoPicker, show:(frame:ScanFrame|null)=>void, foreground:()=>boolean) {
  let alive = true, id = 0
  let active: {frame:ScanFrame; resolve:(r:{result:string})=>void; reject:(e:unknown)=>void; visible:boolean}|undefined
  function check() {
    if (!alive) throw new CameraIssue('cancelled')
    if (!foreground()) throw new CameraIssue('unavailable')
  }
  async function authorize(current = () => alive) {
    check()
    let permission = await picker.getCameraPermissionsAsync()
    if (!current() || !alive) throw new CameraIssue('cancelled')
    if (!foreground()) throw new CameraIssue('unavailable')
    if (!permission.granted && permission.canAskAgain) permission = await picker.requestCameraPermissionsAsync()
    if (!permission.granted) throw new CameraIssue('permission_denied')
    check()
  }
  function close(frame:ScanFrame | undefined, value?:string, cause:unknown = new CameraIssue('cancelled')) {
    if (!frame || !active || frame !== active.frame) return
    const request = active
    active = undefined
    if (alive && request.visible) show(null)
    if (value !== undefined) request.resolve({result:value})
    else request.reject(cause)
  }
  const driver: CameraDriver = {
    scan(kind) {
      if (active) throw new CameraIssue('unavailable')
      check()
      const frame = {id:++id,kind}
      return new Promise((resolve,reject) => {
        active = {frame,resolve,reject,visible:false}
        authorize(() => active?.frame === frame).then(() => {
          if (active?.frame !== frame) return
          active.visible = true
          show(frame)
        }).catch(e => close(frame,undefined,e))
      })
    },
    async select(kind, maxSeconds) {
      check()
      if (kind !== 'gallery') await authorize()
      const media = kind === 'video' ? 'video' : 'image'
      const options:Options = {mediaTypes:[media === 'video' ? 'videos' : 'images'], allowsEditing:false, base64:false, exif:false,
        ...(media === 'video' ? {videoMaxDuration:maxSeconds} : {})}
      const result = await (kind === 'gallery' ? picker.launchImageLibraryAsync(options) : picker.launchCameraAsync(options))
      if (!alive || result.canceled) throw new CameraIssue('cancelled')
      const asset = result.assets?.[0]
      if (!asset || result.assets?.length !== 1 || (asset.type ?? asset.mimeType?.split('/')[0]) !== media ||
        !/^(?:file:\/\/|content:\/\/|\/)/i.test(asset.uri)) throw new CameraIssue('execution_failed')
      return localFile(asset.uri, asset.fileName, asset.fileSize)
    },
  }
  return {
    driver,
    decode(frame:ScanFrame, type:string, data:string) {
      if (typeof data !== 'string' || !data.length) return
      if (frame.kind === 'qr' ? type === 'qr' : linearCodes.some(s=>s===type)) close(frame,data)
    },
    cancel(frame:ScanFrame) { close(frame) },
    failed(frame:ScanFrame) { close(frame,undefined,new CameraIssue('unavailable')) },
    visibility(state:string) {
      if (state === 'background' || (active?.visible && state !== 'active')) close(active?.frame)
    },
    dispose() { alive = false; close(active?.frame) },
  }
}
