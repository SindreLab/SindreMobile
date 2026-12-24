import React,{createContext} from 'react'
import {Text,View} from '@tarojs/components'

/** 小程序没有端侧 Tasks 桥，不挂载 DOM 预览、不申请摄像头、不展示伪造识别结果。 */
function Notice({name}:{name:string}) {
  return <View><Text>{name}：当前微信小程序尚无本地模型支持。</Text></View>
}
export const VisionTrackerProvider=createContext<unknown>(null)
export interface TrackerProps{runtime?:unknown;host?:unknown;onResult?:(value:unknown)=>void;className?:string}
export const HandTracker=(_props:TrackerProps)=><Notice name="手部跟踪" />
export const FaceTracker=(_props:TrackerProps)=><Notice name="面部跟踪" />
export const PoseTracker=(_props:TrackerProps)=><Notice name="姿态跟踪" />
export const ObjectDetector=(_props:TrackerProps)=><Notice name="物体检测" />
