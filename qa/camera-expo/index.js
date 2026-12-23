import { createElement, Fragment } from 'react'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { CameraHost } from 'sindremobile/hardware/camera/expo'
import CameraExample from './example'
registerRootComponent(() => createElement(SafeAreaProvider,null,createElement(Fragment,null,createElement(CameraExample),createElement(CameraHost))))
