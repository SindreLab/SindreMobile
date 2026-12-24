// 开发者检查：项目选装 Expo SDK 58 对应包后，用 tsc --noEmit 编译；不请求系统权限。
import * as Notifications from 'expo-notifications'
import * as Calendar from 'expo-calendar'
import * as Contacts from 'expo-contacts'
import * as TaskManager from 'expo-task-manager'
import * as BackgroundTask from 'expo-background-task'
import * as Application from 'expo-application'
import {setNativeSystemHosts} from '../src/system/setup/index.native.ts'

setNativeSystemHosts({notifications: Notifications, calendar: Calendar, contacts: Contacts,
  taskManager: TaskManager, backgroundTask: BackgroundTask, application: Application})
