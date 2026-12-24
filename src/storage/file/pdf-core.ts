import {capabilityFailure,type Result} from '../../platform/capability.ts'
import type {MobileFile} from './reference.ts'
import type {createFileActions} from './operations.ts'
type Preview=Awaited<ReturnType<ReturnType<typeof createFileActions>['preview']>>
type PDFView=Extract<Preview,{ok:true}>['value']
export interface PDFSession {close():void}
export type PDFViewer=(file:MobileFile,view:PDFView)=>Promise<PDFSession|void>
let viewer:PDFViewer|undefined
/** 仅应用显式绑定 PDF 查看器，不安装原生 PDF 插件，不发往外部服务。 */
export function setPDFViewer(next?:PDFViewer){viewer=next}
type Popup={close():void;navigate(uri:string):void;isClosed():boolean}
export function createPDF(preview:ReturnType<typeof createFileActions>['preview'],platform:()=>string,openPopup?:()=>Popup|null,platformViewer?:PDFViewer){
 return {async open(file:MobileFile):Promise<Result<PDFSession>> {
    const host=viewer??platformViewer,p=platform()
    const fail=(reason:'unsupported'|'unavailable'|'execution_failed',message:string)=>capabilityFailure<never>('pdf.open',p,reason,message)
    if(!host&&!openPopup)return fail('unsupported','请在此宿主接入 PDF 阅读器。')
    // 浏览器同步取得用户点击许可，之后才异步验证文档。
    let popup:Popup|null=null
    if(!host&&openPopup){try{popup=openPopup()}catch{}if(!popup)return fail('unavailable','请直接点击按钮并允许打开本地 PDF 预览。')}
    const result=await preview(file)
    if(!result.ok){popup?.close();return result}
    const view=result.value
    if(view.kind!=='pdf'){popup?.close();view.release();return fail('unavailable','所选内容不是 PDF 文档。')}
    let session:PDFSession|void
    try{
      if(host)session=await host(file,view)
      else if(popup&&view.uri)popup.navigate(view.uri)
      else throw Error('viewer unavailable')
    }catch{popup?.close();view.release();return fail('execution_failed','PDF 查看器未能打开文档。')}
    let closed=false,timer:ReturnType<typeof setInterval>|undefined
    function close(){if(closed)return;closed=true;if(timer)clearInterval(timer);try{popup?.close();session?.close()}finally{view.release()}}
    if(popup)timer=setInterval(()=>{if(popup?.isClosed())close()},750)
    // 无内存 URI（或平台已接收临时文件）不保留 H5 URL；用户可调用 close 释放阅读器会话。
    if(!popup&&!view.uri)view.release()
    return {ok:true,value:{close}}
 }}
}
