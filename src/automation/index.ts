import { lifecycle } from '../app/lifecycle'
import { apps } from '../system/apps'
import { createAutomation } from './core.ts'
export type {
  AutomationControl,
  AutomationScope,
  AutomationOptions,
  Point,
  Bounds,
  ActionTarget,
} from './core.ts'
/** 应用内部辅助操作；默认没有注册控件、不启用系统级服务。 */
export const automation = createAutomation({ lifecycle, openApp: (id) => apps.open(id) })
