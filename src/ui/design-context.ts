import { createContext } from 'react'
import type { Design } from './design'

/** 宿主只解析系统偏好，业务组件共用语义参数。 */
export const DesignContext = createContext<Design | null>(null)
