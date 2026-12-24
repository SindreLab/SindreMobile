import { useEffect, useRef, useState } from 'react'
import { AppState, Modal, Platform, StyleSheet, Text, useColorScheme, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Camera, CameraView, scanFromURLAsync } from 'expo-camera'
import * as ImagePicker from 'expo-image-picker'
import { registerNativePermissionHost } from '../../system/permission/index.native'
import { Action } from '../../ui'
import palette from '../../theme/native-tokens.json'
import { bindNativeCamera } from './access'
import { createExpoCameraDriver, linearCodes, type ScanFrame } from './expo-driver'

/** 可选原生入口。在应用根挂 <CameraHost /> 一次；没有用户操作时既不建相机视图，也不申请授权。 */
export function CameraHost() {
  const colors = palette[useColorScheme() === 'dark' ? 'dark' : 'light']
  const [frame, setFrame] = useState<ScanFrame | null>(null)
  const [torch, setTorch] = useState(false)
  const owner = useRef<ReturnType<typeof createExpoCameraDriver> | null>(null)
  useEffect(() => {
    const host = createExpoCameraDriver(
      ImagePicker,
      (next) => {
        setTorch(false)
        setFrame(next)
      },
      () => AppState.currentState === 'active',
      (uri, kind) => scanFromURLAsync(uri, kind === 'qr' ? ['qr'] : [...linearCodes]),
      Platform.OS !== 'ios',
    )
    const unbindCameraPermission = registerNativePermissionHost('camera', {
      check: Camera.getCameraPermissionsAsync,
      request: Camera.requestCameraPermissionsAsync,
    })
    const unbindMicrophonePermission = registerNativePermissionHost('microphone', {
      check: Camera.getMicrophonePermissionsAsync,
      request: Camera.requestMicrophonePermissionsAsync,
    })
    owner.current = host
    const unbind = bindNativeCamera(host.driver)
    const listener = AppState.addEventListener('change', host.visibility)
    return () => {
      listener.remove()
      unbind()
      unbindCameraPermission()
      unbindMicrophonePermission()
      host.dispose()
      owner.current = null
    }
  }, [])
  if (!frame) return null
  const title = frame.kind === 'qr' ? '扫描二维码' : '扫描条码'
  const cancel = () => owner.current?.cancel(frame)
  return (
    <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={cancel}>
      <SafeAreaView style={[styles.shell, { backgroundColor: colors.paper }]} onAccessibilityEscape={cancel}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        <View style={styles.preview}>
          <CameraView
            key={frame.id}
            style={StyleSheet.absoluteFill}
            facing="back"
            mode="picture"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: frame.kind === 'qr' ? ['qr'] : [...linearCodes] }}
            onMountError={() => owner.current?.failed(frame)}
            onBarcodeScanned={(e) => owner.current?.decode(frame, e.type, e.data)}
          />
          <View
            pointerEvents="none"
            accessible={false}
            style={[styles.mark, { aspectRatio: frame.kind === 'qr' ? 1 : 2.4 }]}
          />
        </View>
        <View style={styles.footer}>
          <Text style={[styles.hint, { color: colors.muted }]}>
            将{frame.kind === 'qr' ? '二维码' : '条码'}置于取景框内，
            {frame.continuous ? '连续识别，可点完成结束。' : '识别后自动返回。'}
          </Text>
          <Action onPress={() => setTorch((v) => !v)}>{torch ? '关闭补光' : '开启补光'}</Action>
          {frame.continuous && <Action onPress={() => owner.current?.finish(frame)}>完成扫描</Action>}
          <Action onPress={cancel}>取消扫描</Action>
        </View>
      </SafeAreaView>
    </Modal>
  )
}
const styles = StyleSheet.create({
  shell: { flex: 1 },
  title: { fontSize: 22, fontWeight: '600', paddingHorizontal: 20, paddingVertical: 14 },
  preview: { flex: 1, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  mark: {
    width: '68%',
    maxWidth: 340,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: 'rgba(255,255,255,0.90)',
  },
  footer: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 8, gap: 12 },
  hint: { fontSize: 15, lineHeight: 22 },
})
