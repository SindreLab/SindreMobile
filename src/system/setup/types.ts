import type { AlarmKitHost, ExpoNotificationHost } from '../notification/index.ts'
import type { ExpoPersonalHost } from '../personal/core.ts'
import type { BackgroundHost } from '../background/index.ts'
import type { AppsHost } from '../apps/core.ts'

/** 只注入应用已安装的模块；从 Web 或微信导入 SDK 不会打包 Expo 可选依赖。 */
export type SystemDevice = Partial<
  AlarmKitHost & NonNullable<ExpoPersonalHost['platform']> & NonNullable<AppsHost['platform']>
>
export type NativeSystemServices<F extends string = string> = {
  notifications?: ExpoNotificationHost
  channelId?: string
  contacts?: ExpoPersonalHost<F>['contacts']
  calendar?: ExpoPersonalHost<F>['calendar']
  taskManager?: BackgroundHost['taskManager']
  backgroundTask?: BackgroundHost['backgroundTask']
  application?: AppsHost['application']
  updates?: AppsHost['updates']
  device?: SystemDevice | null
}
