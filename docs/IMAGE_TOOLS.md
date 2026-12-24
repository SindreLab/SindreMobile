# 本地图片和通用二维码

使用统一公开接口，无需手工构造编辑器。不会上传、打开二维码内容或请求相机权限；图片源始终保留。

```ts
import { image, qrcode } from 'sindremobile'

const selected = await image.pick()
if (selected.ok) {
  const small = await image.compress(selected.value, { quality: .8, maxSide: 1920 })
  if (small.ok) {
    try { await showOrSave(small.value.uri) } finally { await small.value.release() }
  }
}
const code = await qrcode.generate('订单 QA-204')
if (code.ok) showQRCode(code.value.imageUri)
```

二维码默认 M 纠错、每模块 4 像素、4 模块静区。可调 `correction: 'L'|'M'|'Q'|'H'`、`scale` 和 `quietZone`。返回 GIF Data URI、SVG、模块矩阵以及宽度，普通组件可直接显示；本地已有 LAN 配对码复用同一个 qrcode-generator 编码器。中文和 emoji 按 UTF-8 Byte 编码，不修改库的全局字符编码；读码器对 UTF-8 的识别策略各异，真机扫码验收必要。输入与二维码容量有明确上限，禁止裁掉静区或降低黑白对比。

已有原图像素，直接用相同入口：

```ts
import { image } from 'sindremobile'
import { ImageAnnotator } from 'sindremobile/graphics'

const cut = await image.crop(rgba, [x, y, width, height])
const annotated = await image.annotate(rgba, [{kind:'distance',from:[12,8],to:[42,16]}], {radius:3})
// 界面需交互时 <ImageAnnotator src={localPath} onChange={saveMarks}/>
// 标注坐标始终在原图；距离和可选毫米标定沿用已有 getImageDistance。
```

| 输入与能力 | H5 | 微信小程序 | Android/iOS |
|---|---|---|---|
| RGBA 像素裁剪与点/距离线标注 | 支持 | 支持 | 支持 |
| 文件裁剪（PNG）、文件烘焙标注（PNG） | 真实 Canvas 编解码 | 原生临时路径直接裁剪/绘制暂无可验证同义编码接口；保留像素路径和已有标注 UI | 原生文件裁剪：选配官方 SDK；文件烘焙标注需要已解码 RGBA 输入或显式宿主 |
| 文件压缩与尺寸控制 | Canvas JPEG/PNG/WebP（实际浏览器编解码） | 官方 compressImage；质量仅对 JPEG 有效，编码格式由宿主决定，显式要求不同格式会失败 | 选配 Expo ImageManipulator 58.0.16 |
| 二维码生成 | 同一离线 JS 库 | 同一库、GIF/SVG 接宿主显示方式 | 同一库 |

输入可为 `Blob`、`MobileFile`（相册选择结果）、本地文件路径或已解码像素。H5 不自动下载 URL；原生与微信只接受本机文件路径。像素坐标从左上角开始，裁剪和标注输出独立副本。H5 和 Expo 压缩默认 JPEG 质量 0.8、最长边 1920（不放大），透明图像 H5 JPEG 输出白底，需保留透明度时指定 PNG；不保证每个文件必然变小。输出为临时 URI/H5 Blob，调用方自行保存及释放。控制预算：本地 Blob ≤64 MiB、解码尺寸≤8192/1600万像素、标注≤128及绘制步数预算。

## Expo 可选接入

业务的原生宿主按 Expo SDK 安装 `expo-image-manipulator`，注册一次：
```ts
import * as ExpoImage from 'expo-image-manipulator'
import {setImageEditor} from 'sindremobile/graphics/image'
import {createNativeImageEditor} from 'sindremobile/graphics/image/native'
setImageEditor(createNativeImageEditor(ExpoImage, {info: getAuthorizedLocalImageSize, releaseOwned: deleteOwnTemporaryImage}))
```
`info` 从宿主已选的本地文件获得实际像素尺寸；删除回调只允许清理本次生成的缓存。没有这些宿主时返回 unsupported。原生 API 使用官方 context crop/resize/render/save 及释放，不打包到 H5/微信。系统录屏独立于图片截图/本地录制，须有对应平台的真实权限与录屏宿主，本入口不冒充 `screen.record()`。

参考：[Expo SDK 58 ImageManipulator](https://docs.expo.dev/versions/v58.0.0/sdk/imagemanipulator/) · [微信 compressImage](https://developers.weixin.qq.com/miniprogram/dev/api/media/image/wx.compressImage.html) · [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)。

用官方 SDK 58.0.16 原始 .d.ts 核对签名；本云机实际 Expo 消费者严格类型进程受资源限制中止，最终由独立原生图形 QA 的真实 SDK 严格编译补验。定向开发自检：Node 5 个单测（实际 QR 编码器、像素结果、明确标记的原生/微信测试宿主、取消与释放），严格 TS 检查图像核心。Chromium 158.0.8127.0 的文件裁剪 64×48 原像素、JPEG 压缩 100×50、标注颜色准确、源 Blob 字节一致、二维码132×132解码显示，外部请求0。没有进行真实微信 AppID/Android/iPhone 的相册、编码器、扫码解码或高清性能验收，留待合包统一验证。
