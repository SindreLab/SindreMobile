import { createMediaPipeAI } from '../../src/ai/mediapipe-web.ts'
import { createWebVision } from '../../src/ai/vision/web-tasks.ts'
const sdk = () => import('@mediapipe/tasks-vision')
const ai = createMediaPipeAI(sdk)
const tasks = createWebVision(sdk)
export const classify = (canvas: HTMLCanvasElement) => ai.vision.classify(canvas)
export const hand = (canvas: HTMLCanvasElement) => tasks.vision.detectHand(canvas)

import {createWebLanguageAudio} from '../../src/ai/web-language-audio.ts'
export const multimodal = () => createWebLanguageAudio({ audioSDK:()=>import('@mediapipe/tasks-audio'), textSDK:()=>import('@mediapipe/tasks-text') })
