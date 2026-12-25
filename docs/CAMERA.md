# 相机与相册

从 `sindremobile` 导入 `camera`、`image`。在用户点击时调用；打开页面、挂载和检验环境都不会申请相机权限。返回 `Result`，取消与拒绝分开处理。[完整业务示例](../examples/camera/index.tsx)。

```tsx
import { camera, image } from 'sindremobile'

const scanned = await camera.scanBarcode()           // 或 scanQRCode()
if (scanned.ok) setNumber(scanned.value)             // 文本，不自动打开链接
const picked = await image.pick()                     // 单张图片，不读取整库
if (picked.ok) setAttachment(picked.value)            // MobileFile，不自动上传
```

以上两段分别放到自己的按钮事件中。一张图片用 `camera.takePhoto()`；一段视频用 `camera.recordVideo({maxSeconds: 15})`。最长拍摄时间默认 10 秒，可设为 3–60 的整数，实际剪辑/录像上限由系统决定。媒体结果的 `name` 与可选 `size` 可用于展示；浏览器返回 `blob`，原生与微信返回本地临时 `path`。临时文件不保证跨应用重启有效；本库不上传、不建立图库索引、不索取 Base64 / EXIF，也不保证文件本身不含元数据。设备原生上传需要另行可用的传输实现。

| 平台 | 扫码、条码 | 拍照、录像 | 选择图片 |
| --- | --- | --- | --- |
| 微信小程序 | 微信官方 `scanCode` 指定码制 | `chooseMedia` 限定相机和媒体类型 | `chooseMedia` 限定相册、单张图片 |
| Android / iOS · CLI 默认模板或装下述宿主 | 默认单次取景识别，可取消；识别后卸载相机视图 | Expo 系统拍摄窗口 | Expo 系统选取器，仅手选单张 |
| Android / iOS · 自有 App 未挂宿主 | 明确返回 `unsupported`，可继续手输 | `unsupported` | `unsupported` |
| H5 | `unsupported`，不误开桌面文件框当作扫码 | `unsupported`，不把图库文件谎报为拍摄 | 支持可取消的原生文件选择器；旧 WebView 缺取消事件则不弹窗 |

首次扫码或拍摄才由平台显示系统授权。相册操作不先请求相机或整库读取权限。扫描不接受其他码制代替本次选择，不自动处理文本；不后台保留摄像头。按钮连点不会叠加窗口，后一次返回 `unavailable`。用户取消是 `cancelled`，权限被拒是 `permission_denied`，不弹循环提示。缺硬件、缺宿主、模拟环境和权限被禁不是成功。微信官方扫码窗口由平台提供取景及相册入口；独立原生新增补光切换和连续扫码。录像编辑在媒体模块处理，不在相机内重复建设；Android 系统回收整个业务进程后的结果恢复尚未实现。

### 相册识码与连续扫码

```ts
const fromPhoto = await camera.scanAlbum() // 手工选一张本地图片，仅 QR；Android 可传 'barcode'
const stopped = await camera.scanContinuous(value => addScannedNumber(value), {
  kind: 'qr', repeatDelayMs: 1200, signal: cancelController.signal,
})
if (stopped.ok) showCount(stopped.value.count)
```

相册仅使用 Expo 系统选择器选一张，不需要相机授权；Expo SDK 的 iOS 仅支持相片二维码，调用一维条码提前返回 `unsupported`。Android 支持现有条码类型（取决实际硬件和码质）；同一图含多种不同匹配内容时不猜测。连续扫码保持自己可见的相机页，用户可点「开启补光」「完成扫描」或「取消扫描」，支持异步逐条回调、同码去重窗口及提前取消。回调未完成时不会堆积事件；离开前台、取消、卸载释放相机，不在后台采集。完成返回已交给回调的识别数量，取消不伪造成功。微信单次 `scanCode` 与连续扫码是两条真实入口。连续扫码的页面放置一次 `<ContinuousScanHost />`（`sindremobile/hardware/camera/scan-host`），用户点按钮时仍调用同一个 `camera.scanContinuous()`。它只在点击后挂载微信原生 [Camera](https://docs.taro.zone/docs/components/media/camera) 的 `mode="scanCode"`，读取 `onScanCode` 报告的码制与文本；没有挂宿主或基础库不支持时明确返回 `unsupported`。离页、系统打断、取消均卸载预览，结束后不自动访问码中的地址。补光需设备支持。H5 保持不支持，不循环打开单次扫码窗口冒充持续识码。微信实体机和真实 AppID 上的权限弹窗、光照和码制识别率仍待验。补光取决本机后置相机是否有灯，不代表实体设备已验。

## 原生：一次接入，其余调用不变

CLI 默认原生模板已经包含相机驱动，无需再挂一次。若是**现有的自有原生应用**（不是 Taro 项目根的默认运行依赖）执行 `npx expo install expo-camera expo-image-picker`。按[示例配置](../qa/camera-expo/app.json)配置两项 Expo 插件、扫码及系统权限说明，然后重新构建原生应用。宿主根部在 `SafeAreaProvider` 内挂一次：

```tsx
import { CameraHost } from 'sindremobile/hardware/camera/expo'

<SafeAreaProvider><App /><CameraHost /></SafeAreaProvider>
```

CLI 生成的原生工作台已在 `templates/expo/index.js` 挂一次宿主，并在 Expo 模板单独锁定了两个依赖。H5、微信和核心模块不因此引入 Expo。自有瘦身 App 可以不挂宿主；扫码、拍摄返回 `unsupported`，请保留手工输入。请勿修改构建时重建的临时目录。Android、iOS 均应重新原生构建，单改网页或只热更新 JS 不会使新硬件模块可用。二维码使用 `qr`；一维条码接受 EAN、UPC、Code 39/93/128、ITF‑14 和 Codabar（以平台实际支持为准）。

## 如何验证

- `node --test tests/camera-media.test.mjs`：合成微信/Expo 适配器覆盖码制、选取来源、按需权限、取消、错误、旧事件、退后台和重复点击。
- 从项目根安装默认依赖，并在 `qa` 安装锁定依赖。运行 `node qa/camera-consumer.mjs`：新建 CLI 消费项目、微信与 H5 构建，Chromium 桌面手机视口真实选一张合成图片、拒错、取消，检查没有上传。可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向 Chromium，`CAMERA_GALLERY_SCREENSHOT` 保存成功状态截图。
- 在 `qa/camera-expo` 执行 `bun install --frozen-lockfile` 后，从根运行 `node qa/camera-expo.mjs`。实际构建两份独立 Hermes 字节码、两端原生工程和权限说明；这**不是**操作真机。
- 真机门槛：自有微信 AppID / Android / iOS 各测一组拒绝、取消、重试、同一个二维码与一维条码、拍照、短录像、相册，退出后相机指示灯熄灭。使用专用测试装置和人工码，不读真实相册。真机验收未完成前，不将能力记为三端真机通过。

依据：[Taro chooseMedia](https://docs.taro.zone/docs/apis/media/video/chooseMedia/)、[微信 scanCode](https://developers.weixin.qq.com/miniprogram/dev/api/device/scan/wx.scanCode.html)、[Expo Camera](https://docs.expo.dev/versions/v58.0.0/sdk/camera/)、[Expo ImagePicker](https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/)。

