import React from 'react'
import { registerRootComponent } from 'expo'
import { AppState, NativeModules, PermissionsAndroid, Platform } from 'react-native'
import Zeroconf from 'react-native-zeroconf'
import { setNativeActionHosts } from 'sindremobile/system/actions'
import { configureNativeNearby, configureNativeChat, configureNativeCall, configureNativeHttps } from 'sindremobile/connect'
import { setNativePeripheralHost } from 'sindremobile/hardware/peripherals'
import { setExpoSensorHost } from 'sindremobile/hardware/sensor'
import { setScreenRecordingHost } from 'sindremobile/hardware/controls'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { CameraHost } from 'sindremobile/hardware/camera/expo'
import FieldNotes from './examples/field-notes/pages/index/index'
import sampleFeed from './sample-feed.json'

// 只登记惰性工厂。导入应用或渲染首屏都不扫描、不广播、不请求本地网络权限。
if (Platform.OS === 'android' || Platform.OS === 'ios') configureNativeNearby({
  platform: Platform.OS,
  available: () => !!NativeModules.RNZeroconf,
  create: () => new Zeroconf(),
  foreground: () => AppState.currentState === 'active',
  onBackground: stop => { const listener = AppState.addEventListener('change', s => {
    if (s === 'background') stop()
  }); return () => listener.remove() },
})

// 只登记模块；首次启动不点亮手电筒、不访问外设，也不开始传感器采样。
if (Platform.OS === 'android' || Platform.OS === 'ios') {
  const device = require('expo-modules-core').requireOptionalNativeModule('SindreMobilePeripherals')
  if (device) {
    setNativePeripheralHost(device)
    setExpoSensorHost({ Proximity: device })
  }
}

// 显式选装才有原生模块。此处只读取能力，不弹窗、不录音、不采集屏幕。
if (Platform.OS === 'android') {
  const projection = require('expo-modules-core').requireOptionalNativeModule('SindreScreenRecording')
  if (projection) setScreenRecordingHost(projection)
}

// 注册剪贴板方法不读取任何内容；只会在前台用户点击复制 / 读取预览时加载官方 Expo 模块。
if (Platform.OS === 'android' || Platform.OS === 'ios') setNativeActionHosts({clipboard:{
  setStringAsync: text => require('expo-clipboard').setStringAsync(text),
  getStringAsync: () => require('expo-clipboard').getStringAsync(),
}})

// 不使用 registerGlobals 或 getUserMedia：仅建已由两端确认的数据通道；没有 ICE 云服务器。
if (Platform.OS === 'android' || Platform.OS === 'ios') configureNativeChat({
  available: () => !!NativeModules.WebRTCModule,
  createConnection: config => { const { RTCPeerConnection } = require('react-native-webrtc'); return new RTCPeerConnection(config) },
  sha256: bytes => { const { digest, CryptoDigestAlgorithm } = require('expo-crypto'); return digest(CryptoDigestAlgorithm.SHA256, bytes) },
})

// 仅显式进入通话才访问官方 WebRTC。接收屏幕不需要相机/麦克风；iOS 不假装已安装 Broadcast Extension。
if (Platform.OS === 'android' || Platform.OS === 'ios') configureNativeCall({
  available: () => !!NativeModules.WebRTCModule,
  foreground: () => AppState.currentState === 'active',
  onBackground: stop => { const sub = AppState.addEventListener('change', s => { if (s === 'background') stop() }); return () => sub.remove() },
  createStream: tracks => { const { MediaStream } = require('react-native-webrtc'); return new MediaStream(tracks) },
  captureUser: constraints => require('react-native-webrtc').mediaDevices.getUserMedia(constraints),
  ...(Platform.OS === 'android' ? {captureDisplay: () => require('react-native-webrtc').mediaDevices.getDisplayMedia({video:true})} : {}),
  release: (stream, owned) => stream.release(owned),
})

// Android / iOS 前台收件桥：只登记工厂。不在首屏生成证书、请求网络权限或开启端口。
if (Platform.OS === 'android' || Platform.OS === 'ios') {
  const native = () => require('expo-modules-core').requireOptionalNativeModule('SindreLocalHttps')
  configureNativeHttps({
    available: () => !!native(), foreground: () => AppState.currentState === 'active',
    permission: async () => Platform.OS === 'ios' || !native().needsLocalPermission() || await PermissionsAndroid.request('android.permission.ACCESS_LOCAL_NETWORK') === 'granted',
    onBackground: stop => { const sub = AppState.addEventListener('change', state => { if(state === 'background') stop() }); return () => sub.remove() },
    getIdentity: () => native().getIdentity(), getLocalAddress: () => native().getLocalAddress(), randomBytes: n => require('expo-crypto').getRandomBytes(n),
    events: fn => { const sub = native().addListener('localRequest', fn); return () => sub.remove() },
    start: (...args) => native().start(...args), allowBody: (...args) => native().allowBody(...args),
    reply: (...args) => native().reply(...args), stop: () => native().stop(),
    sender: {open:(...args)=>native().openSend(...args),prepare:(...args)=>native().prepareSend(...args),
      upload:(...args)=>native().uploadSend(...args),close:id=>native().closeSend(id),
      progress:fn=>{const sub=native().addListener('localProgress', e=>fn(e.id,e.bytes));return ()=>sub.remove()}},
  })
}

// 原生与 Taro 继续使用同一个业务页和同一项非敏感配置。
globalThis.__SINDRE_SAMPLE_FEED__ = sampleFeed
function Root() {
  // 挂载仅登记驱动；取景/授权都在用户点击以后，不影响启动与手输入口。
  return React.createElement(SafeAreaProvider, null,
    React.createElement(FieldNotes),
    React.createElement(CameraHost),
  )
}
registerRootComponent(Root)
