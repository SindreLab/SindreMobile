# 图像标注与测量、二维轮廓和三维 STL 预览

已有二维折线时用 `LineDrawing`；要查看可旋转的 STL 时用 `ThreeViewer`。要在参考图上标点、量两点的直线距离，用 `ImageAnnotator`。三者均使用独立图形入口；图像/轮廓不会加载 3D 引擎，标注也不修改原文件。

```tsx
import { LineDrawing, ThreeViewer } from 'sindremobile/graphics'

const paths = [{ points: [[0, 0], [20, 0], [15, 8], [0, 5]] as const, closed: true }]
<LineDrawing paths={paths} label="零件的俯视轮廓" height={220} />

// H5：也可以直接传已有的 ArrayBuffer，不需要先上传。
<ThreeViewer src="/models/part.stl" label="偏心衬套" maxBytes={16 * 1024 * 1024} />
```

### 图像标注与测量

```tsx
import { useState } from 'react'
import { ImageAnnotator, type ImageMark } from 'sindremobile/graphics'

function ImageNotes({ src }: { src: string }) {
  const [marks, setMarks] = useState<readonly ImageMark[]>([])
  return <ImageAnnotator src={src} initialMarks={marks} onChange={setMarks} />
}
// 多张图片请按源分别保存标注，例如：<ImageNotes key={src} src={src} />
```

- 点击「测距」后点起点和终点；「标记点」只需点一次。支持取消起点、撤销/重做。键盘聚焦画布后方向键每次移动 1 个原图像素，Shift 加速到 10，回车放置，Escape 取消。黑边点选不会生成错误坐标。
- 默认测量单位为 **px**。已知物理标定时，传 `pixelSpacing={0.2}`（每像素 0.2 mm）或 `pixelSpacing={[xMm, yMm]}`（横纵间距不同）；标定值无效时仍可标点，但不会给出虚假的毫米数。无需界面即可调用 `getImageDistance(from, to, pixelSpacing?)`。
- `onChange` 返回独立标注列表，普通点为 `{kind:'point',at:[x,y]}`，测量线为 `{kind:'distance',from:[x,y],to:[x,y]}`。坐标均为解码后原图坐标，左上为原点、y 向下，独立于设备像素比或视口宽度。组件不上传照片，也不替宿主保存；载入时可通过 `initialMarks` 恢复。多个图源不可共享一份历史。
- PNG/JPEG、本地 Blob URL，以及浏览器可显示的其它图像均由浏览器解码；不需要读取图像像素或调用第三方服务。微信使用原生 `Image` + 叠加层；Expo 使用 React Native `Image` + `Pressable`，不依赖 SVG 或 WebView。应传入宿主能读取的图片地址，优先本地 PNG/JPEG 或有权限的 HTTPS URL。键盘光标仅适用于 H5；浏览器或编译结果不等于手机真机验收。

**二维。** `paths` 接受多条独立折线，可混用开口线与闭环。点顺序即连线顺序，保持等比例、y 向上；不会把轮廓变成填色面或在开口线两端补直线。空输入和无效坐标分别有提示，不伪造轮廓。

**三维。** H5 按需加载 Three.js 的 [STLLoader](https://threejs.org/docs/pages/STLLoader.html) 与 [OrbitControls](https://threejs.org/docs/pages/OrbitControls.html)，要求 WebGL 2。不从第三方 CDN 取代码或上传模型。支持相对地址、本页创建的 Blob URL、允许跨域读取的 HTTPS 地址或已有的 `ArrayBuffer`；默认输入上限 16 MiB，`maxBytes` 可调，单位为字节。STL 材质和单位不是尺寸测量依据。

- 拖动旋转，滚轮/双指缩放；聚焦后，方向键旋转，`+`/`-` 缩放，`Home` 恢复初始视角；手机可直接点「复位」。
- 首次加载、读取失败、缺少 WebGL 2、图形上下文中断，各有明确反馈。失败时可重试，卸载或换源会中止旧的读取并释放资源。没有持续动画循环。
- H5 正常使用可选依赖 `three@~0.185.1`。此仓库的开发依赖已固定匹配版本。微信构建不打包该引擎。

| 平台 | 二维 | 三维 |
| --- | --- | --- |
| Taro H5 | SVG，浏览器验收 | STL + WebGL 2，浏览器验收 |
| 微信小程序 | 节点 Canvas 2D；已编译，待设备验图 | 二进制 STL：节点 WebGL 1、触摸旋转/双指缩放、最前表面测距；无 WebGL 可返回二维；真机待验 |
| Expo Android/iOS | 可选 SVG 宿主；验收结论按下节记录 | 注入可选 Expo GLView 后可预览二进制 STL、旋转/缩放/表面测距；默认不加载原生 GL，待设备验收 |

示例在 [examples/graphics-preview](../examples/graphics-preview)。它使用本地生成的 768 面偏心衬套；不是医疗数据，也不是大模型性能或原生真机结果。

```sh
bun install --frozen-lockfile
cd qa && bun install --frozen-lockfile && cd ..
bun run typecheck
node --test tests/graphics.test.mjs
# 已装 Chrome/Edge 时将 PLAYWRIGHT_CHROMIUM_EXECUTABLE 指向可执行文件
node qa/graphics.mjs
# 或仅启动本机交互示例，按输出的网址打开，Ctrl+C 退出
node qa/graphics.mjs --serve
```

脚本会在独立临时目录从本 SDK 建立消费应用、编译 H5 和微信、启动仅本机可访问的 HTTP 服务，并在真实 Chromium 浏览器测量旋转、缩放、复位前后的像素差。截图和记录写入 `dist/graphics-evidence/`。自动检查不替代手机触控、微信原生 Canvas 和各原生平台的真机验收。

## 图像合成、图表、网格处理

从 `sindremobile/graphics` 导入。处理函数接收已解码的数据，返回新对象；由宿主决定何时保存、新建文件或覆盖。没有默认上传行为或运行时 CDN。

```ts
import { editImage, composeImage, chartLines, editTriangleMesh, editSTL, getGraphicsCapabilities } from 'sindremobile/graphics'
const thumb = editImage(image, {crop:[10,10,120,80], turn:90, grayscale:true})
const merged = composeImage(image,[{image:overlay,left:12,top:4,opacity:.6}])
const paths = chartLines([32,36,null,35,41]) // <LineDrawing paths={paths}/>
const mirror = editTriangleMesh(mesh,{matrix:[-1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]})
if(getGraphicsCapabilities().stlEdit!=='unsupported') {
  const editedBytes=await editSTL(existingBytes,{removeFaces:[0]})
  // editedBytes 是新的二进制 STL；原文件不变。不允许删除全部面。
}
```

- 图像输入为 `{width,height,data}`（RGBA，不预乘 alpha）。编辑顺序为裁剪、翻转、90° 整角度旋转，可选灰度。图层从下至上合成，支持负偏移、透明度、隐藏；默认单次输出上限 16,777,216 像素，可通过 `maxPixels` 调整。纯数值能力不负责平台相册授权/解码。
- 数值网格输入为一维 `positions` 和 `indices`（每 3 个一组），支持局部拖拽笔刷、仿射变换和按面编号删除；镜像时修正三角面绕序。闭合实体布尔另通过下方可选工厂提供。Android、iOS、微信和 H5 的同一条 `await editSTL(bytes, options)` 可以直接编辑**二进制 STL**。无需 WebGL、SVG、网络、文件系统或可选图形库；传入宿主已读取的 ArrayBuffer。输出是新副本，保留文件头和留下三角面的两字节属性，不写原文件。按变换后的顶点重新计算法向，默认 64 MiB 上限，可显式传 `maxBytes`。H5 的文本 STL 仍按需使用 Three.js 官方 STLLoader/STLExporter；原生/微信遇到文本格式明确返回 `unsupported_format`，损坏或预算超限单独报错。可编辑字节不代表能渲染或已在实体设备验过。
- `getGraphicsCapabilities()` 只给能力入口状态，**不创建场景，不证明当前设备已经加载**。例如 H5 有 WebGL2 时 `modelPreview` 仍为 `conditional`。支持二进制编辑的平台将 `stlEdit` 标作 `conditional`（取决于格式和预算）；微信/原生三维预览仍由渲染适配决定；图片远程权限、格式及设备可用性仍要处理。
- 模型量的是两个最前方可见表面点之间的**直线**，不是沿曲面距离，不是屏幕像素，也不是临床精度认证。默认不启用。在 H5 或微信小程序用 `<ThreeViewer src={file} measure modelUnit="mm" onMeasure={save}/>`。STL 本身没有单位；未知时不要指定 mm，默认显示“模型单位”。回调给原 STL 坐标 `{from:[x,y,z],to:[x,y,z],distance}`。点击空白不会造出测量点；测距和旋转互不抢手势。

### 局部雕刻与实体布尔

只移动现有顶点时，使用球形拖拽笔刷；不需要渲染器、实体内核或网络。中心顶点获得完整位移，半径边缘平滑衰减到零。中心和半径使用**输入模型坐标和单位**。如果同次传入 `matrix`，先笔刷后仿射；位置相同的 STL 角点位移相同，不会因文件拆点而开缝。该笔刷不细分三角形、不重网格化，也不修复自相交。

```ts
import { editBinarySTL, editTriangleMesh } from 'sindremobile/graphics/mesh'
const brush = { center: [0, 0, 3], radius: 2, offset: [0, 0, -0.3] } as const
const shaped = await editBinarySTL(selectedSTL, { brush })  // 新 ArrayBuffer，原文件不变
const edited = editTriangleMesh({ positions, indices }, { brush })
```

需要在闭合实体之间求并、交、差时，在**业务宿主**按需安装 `manifold-3d@4.0.0`。只使用笔刷或查看器不安装它。底层使用 [Manifold](https://github.com/elalish/manifold) 的双精度网格接口；引擎初始化一次，同一个函数可反复调用。运算同步执行，较大模型请在宿主可用的 Worker/工作线程中执行，不要阻塞界面。普通 RN Hermes 或微信没有可用的对应 WASM/原生适配时，不启用布尔功能；这不影响笔刷与基础编辑。

```ts
import { createMeshBoolean } from 'sindremobile/graphics/mesh'
import loadManifold from 'manifold-3d' // 仅在需要实体编辑的宿主/工作线程加载
const boolean = createMeshBoolean(await loadManifold())
const cut = boolean('subtract', selectedSTL, cutterSTL, { maxFaces: 50_000 })
if (cut !== null) await saveSTL(cut) // saveSTL 由业务宿主提供
```

- `union` 合并，`intersect` 取公共体积，`subtract` 用右实体切左实体。输入可混用 `{positions, indices}` 或二进制 STL；返回类型随左操作数。没有剩余体积返回 `null`，不会生成伪造的空 STL。
- 需要闭合、朝外的有效实体。诊断区分开口、方向、面数超额或格式错误；不暗中封口或用容差合并几乎重合的点。输入数组和文件均不修改。布尔结果拓扑已变，输出 STL 使用空描述、置零面属性并重算法向；写回 float32 后再次核对闭合性。需要尽量保留精度时，将数值网格作为左操作数。
- 默认两输入面数之和和结果面数分别不超过 `50_000`，可调；不保证峰值内存或吞吐。Web 打包时须让引擎能找到随包分发的 `manifold.wasm`，也可通过初始化器的 `locateFile` 指向自托管文件，不要求使用公共 CDN。
- 开发验证使用包的实际导出、正式 WASM 和预览页同一份 768 面偏心通孔样件。在三个不同截面求交和差，逐条边检查写出的 STL 是否闭合，并检查分割前后体积守恒。另以 Chromium 158 打开只使用这两个公开接口的最小宿主页，实际选择二进制 STL、点击雕刻及切割、保存并重读下载文件。桌面验证不代表 Android、iPhone 或微信真机通过。

| 环境 | 球形笔刷 | 实体布尔 |
| --- | --- | --- |
| H5 | 纯数值/二进制；Chromium 158 已实际操作 | 注入官方 WASM 后实测；不需要 WebGL |
| Expo Android/iOS | 相同的 JS 编辑代码；该笔刷未验手机真机 | 默认不装内核。只有宿主提供兼容模块时启用，未验手机真机 |
| 微信小程序 | 相同的 JS 编辑代码；待 AppID 真机验证 | 未交付微信专用 WASM 适配，不作为内置能力 |
| 无内核的业务 | 照常使用拖拽笔刷、变换和按面删减 | 缺少模块或 Mesh64 接口给出 `code: 'unsupported'`；可禁用布尔工具，不上传模型或假造结果 |

复测：在 `qa/` 运行 `bun install --frozen-lockfile`。已安装 Chromium 时，执行 `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium SINDRE_CAD_BROWSER=1 node --test mesh-cad.mjs`。全部使用仓库合成件；不上传模型。

### 微信三维：不需要额外渲染依赖

```tsx
// bytes：业务已选择的二进制 STL；默认 16 MiB 预览预算
<ThreeViewer src={bytes} measure modelUnit="mm" onMeasure={save}/>
```

也可以给小程序包内路径、已选择的 wxfile 文件或已配置下载域名的 HTTPS 地址。远程模型下到临时文件，先核对字节数再读取，读取后清理本次下载的临时文件；离开或换源取消旧任务。**微信三维不包含 Three.js，也不承诺 ASCII STL。** 使用 [Taro Canvas WebGL 1](https://docs.taro.zone/docs/apis/canvas/RenderingContext) 的深度测试绘制真实三角面；默认不持续刷帧，拖动或触摸控件时才重绘。测量点取最前方可见表面，返回原始坐标与几何单位，不是模型截图或二维距离。

可用性取决于真实设备能否创建 WebGL 上下文、字节预算及微信下载域名设置；失败可重试或回到二维。开发机 WebGL 与小程序代码构建只验证实现，不代替有 AppID 的微信真机验收。

## 真实模型性能基线复测

从工作区执行 `node qa/graphics.mjs --benchmark-stl <本地文件.stl>`，在实际 Chromium/Edge 创建三个新上下文、按真实操作加载并旋转；浏览器服务只监听本机。脚本输出三次首帧、活动帧率、帧间隔和内存快照。内存指 JS 堆与 ArrayBuffer backing storage，不是进程峰值或显存；环境不支持时留空。默认 SDK 上限不变，基准宿主单独按输入文件显式设定上限。

实例：[公开干下颌骨表面扫描](https://zenodo.org/records/21361756)（Kızılay、Kopuz、Çorumlu、Akçer、Eldiven，2026，CC BY 4.0）；此处仅引用来源与测量，不收录原始模型。样本 395,124 个三角面 / 19,756,284 字节，Windows Edge 159 / RTX 4060 三次加载首帧约 385–467 ms，活动旋转约 60 FPS，加载后 JS 堆约 4.7–5.1 MB、backing storage 约 49 MB。桌面移动视口不代表手机；该实物样本也不等同于口内扫描性能。没有据此设真机通过阈值。

## 本次浏览器实测

Windows Edge 159 / WebGL 2 / RTX 4060，390×844 和 320×740 移动视口。768 面合成件的拖动、滚轮、双指手势模拟、键盘旋转均改变绘图区像素；键盘 Home 与按钮复位后绘图区像素差均为 0。单独验证过 503 重试、切回二维中止加载、WebGL 不可用时返回二维。桌面触屏模拟不是手机真机。

[二维原图](evidence/graphics/outline-light-390.png) · [三维浅色原图](evidence/graphics/model-light-390.png) · [窄屏深色原图](evidence/graphics/model-dark-320.png) · [原始测试记录](evidence/graphics/result.json)

## Expo Android / iOS（可选）

同一个业务页继续使用 `<LineDrawing paths={...}/>`。默认 Expo 宿主无需任何图形依赖；使用方想启用二维时，把 Expo 推荐的 [react-native-svg](https://docs.expo.dev/versions/v58.0.0/sdk/svg/) 装入原生宿主，重建原生应用，然后在根组件注入一次：

```tsx
import Svg, { Path } from 'react-native-svg'
import { NativeGraphicsProvider } from 'sindremobile/graphics'

<NativeGraphicsProvider svg={Svg} path={Path}>
  <App />
</NativeGraphicsProvider>
```

- 在 **Expo 宿主**运行 `bun expo install react-native-svg`。当前验证组合为 Expo 58.1.4 / React Native 0.88.2 / SVG 15.16.0。不要给 Taro 或微信的项目安装此依赖。
- 公开子路径由 [原生 CLI](https://github.com/SindreYang/SindreMobile/pull/4) 的 Metro 配置映射到 `src/graphics`。支持读取 `package.json` 导出的模板可自动选择原生实现；使用较早带手工入口表的模板时，在 `entries` 增加 `['sindremobile/graphics', 'graphics/index.native']`。
- 未注册 SVG 仍能编译，屏内说明未启用，不读取文件、不假造图形。业务可继续使用 H5/微信入口，三端传入同一套点。
- 原生 `ThreeViewer` 默认不发网络请求、不嵌 WebView；需要时宿主通过 `createNativeSTLViewer(GLView)` 装配下方的二进制 STL 查看器。Expo GL 不是基础库或二维宿主的必装依赖。
- 验收分开记录：Hermes 产物（只有 JS 字节码）、原生出包（有 Android SVG 或 iOS Pods）、模拟器真实截图（非物理设备）。任一项通过不代表其余项通过。

```sh
# 先在另一个目录检出原生 CLI 的已验提交 3585041c
node qa/native-graphics.mjs /path/to/native-cli-checkout bundle
# 有对应 SDK 可做独立应用验证；选择尚未存在产物的新目录
node qa/native-graphics.mjs /path/to/native-cli-checkout android dist/native-graphics-android
node qa/native-graphics.mjs /path/to/native-cli-checkout ios dist/native-graphics-ios
```

`bundle` 还使用 React 19 与 SVG 的实际类型，对上面的接入示例作严格类型检查。脚本只在独立样例宿主加可选依赖，不改 SDK 根包、默认 Expo 模板、手机权限或任何业务订单。样例全部使用合成件。模拟器由样例内部测试状态切换，不自动确认系统弹窗，不把截图验证写成屏幕按压或真机结果。截图与记录由 [P0 Expo graphics 工作流](../.github/workflows/p0-native-graphics.yml) 保存；Android 真机、iPhone 真机及原生 3D 均不在本次验证内。

[iPhone 17 Pro 模拟器浅色轮廓原图](evidence/graphics/outline-ios-simulator.png)来自签名关闭的测试应用，图中确实由原生 SVG 绘制内外两条轮廓；它不是手机真机或其他状态的验收结果。

**微信渲染器离线证据（非微信真机）**：[390px 浅色](./evidence/graphics/weapp-renderer-core-light-390.png) · [320px 深色](./evidence/graphics/weapp-renderer-core-dark-320.png) · [像素与测量记录](./evidence/graphics/weapp-renderer-core-results.json)。画面是下载与平台适配之外的同一渲染器在桌面 Edge WebGL 1 中直接运行的结果；正式微信触控、Canvas 节点和远程文件读取仍须用真实 AppID 和设备验证。

### Expo Android / iOS：直接使用 GLView 查看、测量

仅在需要三维的 Expo 宿主安装 [expo-gl](https://docs.expo.dev/versions/v58.0.0/sdk/gl-view/)（`bun expo install expo-gl`）并重建原生应用。不要给 H5 和微信项目安装它。下面是完整的原生侧连接；`Preview` 在组件外创建一次：

```tsx
// Preview.native.tsx
import { GLView } from 'expo-gl'
import { createNativeSTLViewer, NativeGraphicsProvider, ThreeViewer } from 'sindremobile/graphics'

const Preview = createNativeSTLViewer(GLView)
export function Model({ bytes }: { bytes: ArrayBuffer }) {
  return <NativeGraphicsProvider three={Preview}>
    <ThreeViewer src={bytes} measure label="模型" onMeasure={({distance}) => console.log(distance)} />
  </NativeGraphicsProvider>
}
```

优先传从业务文件选择器读取的 `ArrayBuffer`。宿主有自己的文件、下载或模型缓存时，用 `createNativeSTLViewer(GLView, { readSource: async (uri, {maxBytes, signal}) => … })` 返回二进制数据，在下载/读入前控制预算并支持取消。未注册读取方法时，传字符串只会给出提示，不会尝试访问地址。换模型或卸载即取消旧读取；未注册三维后端时二维预览不受影响。也可用已有的、符合 `ModelProps` 的自定义三维组件替代 `Preview`。

原生桥接与微信共享三角面、命中与着色实现；两点测的是显示表面在**原始模型坐标**中的直线距离，非屏幕像素。使用 `expo-gl` 帧提交，不在空闲时循环刷新。实现不意味着已通过物理设备：Android/iPhone 首帧、触控、换源及退出后资源回收仍须在完整验收时实测。

**开发自检**：`node qa/native-stl-contract.mjs <QA 依赖目录>`。该独立目录安装 `react@19.3.0`、`react-test-renderer@19.3.0` 和 `esbuild`，均不进入 SDK 的运行依赖。React 生命周期是实际执行，原生控件及 GL 是替身：覆盖正常提交与空闲不刷帧、测量原始坐标、换源取消和卸载释放、无读取器的地址及文件超限。它不验证原生 GPU 与手指触感。Expo 消费项目可使用 TypeScript 的 `react-native` 条件解析此原生专属工厂；H5/微信不能导入该工厂。

文件级裁剪、压缩、标注以及普通二维码，见[图片与二维码公开入口](IMAGE_TOOLS.md)。
