import React, {useEffect, useRef, useState} from 'react'
import {AppState, StyleSheet} from 'react-native'
import {Camera, CameraView} from 'expo-camera'
import {File, Paths} from 'expo-file-system'
import {camera as cameraMedia} from '../../hardware/camera/index.native'
import {createNativeVision} from '../mediapipe-native.native'
import type {NativeFrames, NativeTaskOptions} from '../native/vision'
import {capabilityFailure} from '../../platform/capability'
import {openSnapshotSource, readOwnedCapture} from './snapshot-source'

type Props = {facing:'user'|'environment';onFrames:(source:NativeFrames)=>void;onError:(reason?:string)=>void}
const active=()=>AppState.currentState==='active'
/** iOS 系统权限面板可以短暂进入 inactive；等待返回前台，不在后台打开预览。 */
async function waitForActive(signal:AbortSignal){
  if(active())return
  if(signal.aborted||AppState.currentState==='background')throw Error('cancelled')
  await new Promise<void>((resolve,reject)=>{
    let settled=false
    const finish=(ok:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);sub.remove();signal.removeEventListener('abort',abort);ok?resolve():reject(Error('background'))}
    const abort=()=>finish(false),timer=setTimeout(abort,3000)
    const sub=AppState.addEventListener('change',s=>{if(s==='active')finish(true);else if(s==='background')abort()})
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();else if(active())finish(true)
  })
}
const readFrame=(uri:string,signal:AbortSignal,owned:boolean)=>readOwnedCapture(uri, Paths.cache.uri, path=>new File(path), signal, owned)

/** 只在点击开始且模型已就绪后授权、挂载预览。默认是低频快照，不声称是零拷贝视频流。 */
export function ExpoTrackerCamera({facing,onFrames,onError}:Props) {
  const ref=useRef<CameraView|null>(null), available=useRef(false)
  const [visible,setVisible]=useState(false)
  const callbacks=useRef({onFrames,onError});callbacks.current={onFrames,onError}
  useEffect(()=>{
    let live=true
    available.current=false
    const source=openSnapshotSource({
      async prepare(signal){
        if(!live||!active()||signal.aborted)throw Error('cancelled')
        let p=await Camera.getCameraPermissionsAsync()
        if(!live||!active()||signal.aborted)throw Error('cancelled')
        if(!p.granted&&p.canAskAgain)p=await Camera.requestCameraPermissionsAsync()
        if(!live||signal.aborted)throw Error('cancelled')
        if(!p.granted){callbacks.current.onError('未获得相机权限。');throw Error('permission_denied')}
        await waitForActive(signal)
        if(!live||signal.aborted)throw Error('cancelled')
        setVisible(true)
      },
      async capture(signal){
        if(!live||signal.aborted)throw Error('cancelled')
        if(!active()||!available.current||!ref.current)return null
        const pic=await ref.current.takePictureAsync({quality:.45,exif:false,base64:false,shutterSound:false})
        if(!pic?.uri)throw Error('capture failed')
        return readFrame(pic.uri,signal,true)
      },
      hide(){available.current=false;if(live)setVisible(false)},
    })
    callbacks.current.onFrames(source)
    return ()=>{live=false;available.current=false;source.dispose()}
  },[facing])
  if(!visible)return null
  return <CameraView ref={ref} style={StyleSheet.absoluteFill} mode="picture" facing={facing==='user'?'front':'back'} mirror={false} animateShutter={false}
    onCameraReady={()=>{available.current=true}}
    onMountError={()=>{available.current=false;callbacks.current.onError('无法启动本机摄像头。')}}/>
}

/** 可选 Expo 适配。不配置相机时仍可向 createNativeVision 直接传入已有图像/帧。 */
export function createExpoTrackerHost(options:NativeTaskOptions={}) {
  const capture:NonNullable<NativeTaskOptions['capture']>=async signal=>{
    if(signal.aborted)return capabilityFailure('vision.capture','EXPO','cancelled','拍摄已取消。')
    // 复用硬件层的单次拍照、取消及权限管理；不会去读相册或申请麦克风。
    const result=await cameraMedia.takePhoto()
    if(!result.ok)return result
    if(typeof result.value.path!=='string')return capabilityFailure('vision.capture','EXPO','unavailable','拍照未返回本机文件。')
    try{
      // 这个 URI 属于硬件入口的返回值，不在这里删除；只是读取进入内存。
      const bytes=await readFrame(result.value.path,signal,false)
      if(!bytes||signal.aborted)return capabilityFailure('vision.capture','EXPO','cancelled','拍摄已取消。')
      return {ok:true,value:bytes}
    }catch{return capabilityFailure('vision.capture','EXPO','unavailable','无法读取本机拍摄的图像。')}
  }
  return {runtime:createNativeVision({...options,capture:options.capture??capture}),Camera:ExpoTrackerCamera,previewFit:'cover' as const,mirrorFront:false}
}
