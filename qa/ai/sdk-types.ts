// 编译期用真实安装的官方 API 核对适配层的窄类型；业务可直接传 import()。
import { createMediaPipeAI } from '../../src/ai/mediapipe-web.ts'
const ai = createMediaPipeAI(() => import('@mediapipe/tasks-vision'))
export const classify = (canvas: HTMLCanvasElement) => ai.vision.classify(canvas)
