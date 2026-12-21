# 二维轮廓与三维 STL 预览

已有二维折线时用 `LineDrawing`；要查看可旋转的 STL 时用 `ThreeViewer`。两者从独立入口导入，不要求加载地图、相机或三维编辑器。只做浏览，不改动原始坐标和输入文件。

```tsx
import { LineDrawing, ThreeViewer } from 'sindremobile/graphics'

const paths = [{ points: [[0, 0], [20, 0], [15, 8], [0, 5]] as const, closed: true }]
<LineDrawing paths={paths} label="零件的俯视轮廓" height={220} />

// H5：也可以直接传已有的 ArrayBuffer，不需要先上传。
<ThreeViewer src="/models/part.stl" label="偏心衬套" maxBytes={16 * 1024 * 1024} />
```

**二维。** `paths` 接受多条独立折线，可混用开口线与闭环。点顺序即连线顺序，保持等比例、y 向上；不会把轮廓变成填色面或在开口线两端补直线。空输入和无效坐标分别有提示，不伪造轮廓。

**三维。** H5 按需加载 Three.js 的 [STLLoader](https://threejs.org/docs/pages/STLLoader.html) 与 [OrbitControls](https://threejs.org/docs/pages/OrbitControls.html)，要求 WebGL 2。不从第三方 CDN 取代码或上传模型。支持相对地址、本页创建的 Blob URL、允许跨域读取的 HTTPS 地址或已有的 `ArrayBuffer`；默认输入上限 16 MiB，`maxBytes` 可调，单位为字节。STL 材质和单位不是尺寸测量依据。

- 拖动旋转，滚轮/双指缩放；聚焦后，方向键旋转，`+`/`-` 缩放，`Home` 恢复初始视角；手机可直接点「复位」。
- 首次加载、读取失败、缺少 WebGL 2、图形上下文中断，各有明确反馈。失败时可重试，卸载或换源会中止旧的读取并释放资源。没有持续动画循环。
- H5 正常使用可选依赖 `three@~0.185.1`。此仓库的开发依赖已固定匹配版本。微信构建不打包该引擎。

| 平台 | 二维 | 三维 |
| --- | --- | --- |
| Taro H5 | SVG，浏览器验收 | STL + WebGL 2，浏览器验收 |
| 微信小程序 | 节点 Canvas 2D；已编译，待设备验图 | 明示暂不支持；不下载 STL 或加载三维引擎 |
| Expo Android/iOS | 可选 SVG 宿主；验收结论按下节记录 | 暂不支持；不读取 STL，保留二维入口 |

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
- 原生 `ThreeViewer` 暂无三维 SDK，不发网络请求，也不嵌 WebView。可显示二维轮廓；H5 的完整 STL 旋转/缩放不变。Expo GL / Three 不属于本次依赖。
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
