import Taro from '@tarojs/taro'
import {fileActions} from './actions.ts'
import {createPDF} from './pdf-core.ts'
const isMini=()=>process.env.TARO_ENV==='weapp'
const popup=()=>{if(typeof window==='undefined'||typeof navigator!=='undefined'&&navigator.userActivation?.isActive===false)return null
 const w=window.open('about:blank','_blank')
 if(!w)return null
 try{w.opener=null}catch{w.close();return null}
 return{close:()=>w.close(),isClosed:()=>w.closed,navigate:(uri:string)=>{w.location.href=uri}}
}
export const pdf=createPDF(fileActions.preview,()=>isMini()?'WEAPP':typeof document!=='undefined'?'H5':'UNKNOWN',
 isMini()?undefined:popup,isMini()?async(file)=>{
   if(!file.path||typeof Taro.openDocument!=='function')throw Error('document unsupported')
   await Taro.openDocument({filePath:file.path,fileType:'pdf',showMenu:true})
 }:undefined)
export {setPDFViewer} from './pdf-core.ts'
export type {PDFViewer,PDFSession} from './pdf-core.ts'
