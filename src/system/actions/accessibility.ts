import type { Result } from '../../platform/capability.ts'

/** 未报告的偏好为 null，不能将「未知」解释成用户关闭了辅助功能。 */
export type AccessibilityPreferences = { screenReader: boolean | null; reduceMotion: boolean | null }
/** 只读显示偏好与设置引导。不会安装辅助服务，也不暴露已安装服务名称。 */
export type Accessibility = {
  getStatus(): Promise<Result<AccessibilityPreferences>>
  openSettings(options?: {timeoutMs?: number; signal?: AbortSignal}): Promise<Result<AccessibilityPreferences>>
}
