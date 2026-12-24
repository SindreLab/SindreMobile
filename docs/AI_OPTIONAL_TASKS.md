# OCR、文档扫描、背景移除、降噪与服务化 AI

以下 API 在 #26 的实现范围内；平台选装与真实数据效果**尚未集中验收**。所有选配项默认不装依赖、不下载、不启动相机/麦克风、不发送图像/文档/音频。不支持返回统一 Result，绝不伪造结果。

## 本地 OCR
H5 选装 [Tesseract.js](https://github.com/naptha/tesseract.js)，宿主把实际 worker、WASM 和语言资源部署同源并设置 connect-src 'self'，否则不会装载。只接受已取得的画布、Blob 或图像字节，不接收远端图片 URL。首次调用预热 worker，并发任务串行复用；`ocr.preload()` 可提前准备，`ocr.close()` 释放 worker。Android/iOS 可选 [ML Kit Text Recognition](https://github.com/a7medev/react-native-ml-kit/tree/main/text-recognition) 并接入实际系统提供的本地文件 URI；中文/英文语言由宿主按 SDK 选装，未做原生真实准确性验收。

```ts
import {ai,ocr} from 'sindremobile'
import {createTesseractOCR} from 'sindremobile/ai/optional-hosts'
import {createWorker} from 'tesseract.js'
ai.configure({platform:'h5',extras:{
 ocr:createTesseractOCR(createWorker,{language:'eng',workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang'})
}})
const result=await ocr.scan(canvas)
if(result.ok) render(result.value.text)
```

## 文档扫描与去背景
- `document.scan({image?,maxPages?,signal?})`：H5 复用已有实际取景器，或直接传入画布。通过 `createWebDocumentScanner(scanner)` 接入已由宿主本地加载的 [jscanify/OpenCV](https://github.com/puffinsoft/jscanify)，输出 PNG 页；默认 H5 单页，不把拍照未矫正的图假装扫描结果。原生可选 [RN Document Scanner](https://github.com/WebsiteBeaver/react-native-document-scanner-plugin) 与 `createNativeDocumentScanner(DocumentScanner, ResponseType.Base64)`，iOS VisionKit、Android SDK 是否需要 GMS/下载由所选版本与宿主明确告知。原生插件展示真实摄像头授权界面；用户关闭返回 cancelled，外部取消仅丢弃迟到结果，不能承诺强制关闭插件界面。小程序无经验证的默认扫描后端。
- `image.removeBackground(canvas)` 复用已绑的 MediaPipe ImageSegmenter，默认官方自拍分割模型前景类别 1（人物）；自选模型通过 `foregroundLabels` 指定类别。原生可提供 `{source:jpegBytes,width,height,rgba}`（与原图同坐标及方向、由应用已选图像解码器生成）。返回原分辨率 RGBA；只在背景处把 alpha 设为 0，不生成新图、不改原图，非人物背景应选对应模型。输出遮罩由模型实际产生，无阈值猜测。

## 离线降噪
H5 选配 [RNNoise WASM](https://github.com/shiguredo/rnnoise-wasm) 并由应用提供本地 SDK；不打开麦克风。 `createRNNoiseDriver(()=>Rnnoise.load())` 构建适配器，放入 extras.denoise，然后 `await audio.denoise({samples:monoPCM,sampleRate:48000})`。单声道、48 kHz、归一化 Float32 PCM；沿用 RNNoise 的 480 样本与 PCM16 幅度约定，末帧补零后裁回原长度，执行后释放状态。输出不自动播放/保存，取消不会替换原音频。本批不宣称真实音质/PESQ/STOI 或真机验收。原生和微信需受支持的明确宿主 NoiseDriver，否则 unsupported。

## 服务化 AI（必须明确注入）
`ai.chat({messages,model?},options)`、`ai.stream({messages,model?},{onDelta,signal})`、`ai.infer({model,input},options)` 复用应用自己的服务/认证/传输层；stream 的宿主必须返回真正的 AsyncIterable 文本增量，不能以整段结果冒充流。user messages 和推理 JSON 仅发送明确传入的字段。应用只使用已授权的自身服务；供应商密钥留在应用服务端。没有默认服务、没有隐式云 fallback、本地 OCR/视觉等与服务独立。allowsRemote 同意前不调用 SDK；应用通过 AbortSignal 停止请求，超时/异常不回传原始服务报文。

```ts
ai.configure({platform:'h5',extras:{
  allowsRemote:()=>userEnabledMyService,
  service:{
    chat:(data,signal)=>ourService.chat(data,signal),
    stream:(data,signal)=>ourService.stream(data,signal),
    infer:(data,signal)=>ourService.infer(data,signal)
  }
}})
const r=await ai.stream({messages:[{role:'user',content:'用户明确输入的问题'}]},{
 signal,onDelta:appendVisibleText
})
```

`ourService` 为业务显式配好的服务客户端（可复用 SindreMobile 的 HTTP/流式入口）。它不是 SDK 内置服务器，此示例不会自行发请求。生产使用按平台核实实际传输、认证、服务许可、取消、错误与权限变化。

P1 网络客户端合包后，普通 JSON 调用可直接复用现有认证与请求实现：
```ts
import {http,ai} from 'sindremobile'
import {createHTTPAI} from 'sindremobile/ai/gateway'
const client=http.createClient({baseURL:appOwnedBaseURL})
const service=createHTTPAI(client,{chatRoute:'/ai/chat',inferRoute:'/ai/infer',stream:businessStream})
ai.configure({platform:'h5',extras:{allowsRemote:()=>userEnabledMyService,service}})
```
不默认重试生成请求。原生 P1 写请求必须显式传入服务确实支持的幂等键；如支持，可通过 createHTTPAI 的 idempotencyKey 回调提供每个请求的业务操作键，否则原生写入按已有 HTTP 能力降级。流式协议由应用显式绑定，不虚构 SSE 的 POST 支持。
