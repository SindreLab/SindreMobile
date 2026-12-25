# 用户主动录屏（选装 Android）
 
**用途：**用户点击「录屏」后，在手机本地录制所选应用或屏幕的无声 MP4。它不是远程屏幕共享，不开启辅助服务，也不自动确认任何系统操作。默认构建没有此服务或它的权限。

## 最简调用

```ts
import { screen } from 'sindremobile'

// “录屏”按钮的回调。Promise 在结束并取得真实本地文件后结算，不是打开弹窗时。
async function recordDemo() {
  const result = await screen.record({ maxSeconds: 30 })
  if (!result.ok) { showMessage(result.message); return }
  const clip = result.value
  try { await previewLocalVideo(clip.uri) }
  finally { await clip.release() } // 不再使用时，删除本次文件
}
// “停止并保存”按钮的回调。也可直接点系统常驻通知里的同名操作。
const stopDemo = () => screen.stopRecording()
```

### 启用和录制

1. 从仓库创建的项目：`SINDRE_SCREEN_RECORD=1 bun run build android`（PowerShell：先 `$env:SINDRE_SCREEN_RECORD='1'`）。原生模块只随新 APK 编译；Expo Go、默认 APK 均不含。已有 Expo Android 项目可把本仓 `templates/screen-recording` 加为本地 Expo 模块，并在原生入口将 `requireOptionalNativeModule('SindreScreenRecording')` 结果交给 `setScreenRecordingHost`（来自 `sindremobile/hardware/controls`）。不修改应用其它硬件驱动。
2. 必须在前台由人点击。先显示用途、时长和停止方式；Android 13+ 如有必要询问通知权限。**每次**由系统选择并授权录屏：Android 14+ 可选单个应用或全屏，旧系统是否支持单应用以系统面板为准。拒绝通知、禁用录屏通知渠道或取消录屏不自动再试。
3. 录制时系统通知显示时间，点击「停止并保存」或应用内停止即可结束。到时也自动保存。系统撤销、通知被移除、任务退出时停止，未确认完成的片段不交付；无录制时停止返回 `false`。系统不允许录的窗口不会被绕过。可停止的系统录屏通知是本模块的必要条件。
4. 默认 30 秒，可用 1–120 秒；上限约 64 MiB，最长边 1280、短边不超过 720，24 fps 目标。旋转不会拉伸原始内容；某些设备/应用选择会有留边，编码器不可用或无法核实视频时不会报成功。没有麦克风、系统音频、远端地址或媒体库写入选项。返回 `{uri,mimeType,bytes,durationMs,release}`，时长来自实际媒体文件。仅写本应用私有缓存；需要长期保存时由用户另行导出。已交付临时片段可手动释放，24 小时后再次使用时清理，也可能被系统提前回收。
 
| 平台 | 此入口 |
| --- | --- |
| Android 10+，选装并重新构建 | 平台 MediaProjection + 类型为 mediaProjection 的前台服务；实际按设备、编码器、权限和系统选择器决定 |
| Android 未选装／低版本，iOS、微信、H5 | 返回 `unsupported`；摄像头录像或应用内截图不冒充系统录屏 |

### 开发和集中验收

从公开包入口运行：`node --test tests/screen-recording*.test.mjs`。Node 测试覆盖未选装、iOS降级、需前台、时长/本地 URI、并发、主动停止/释放、拒绝与取消；Android/iOS 宿主为合成驱动。CLI 测试从同一生成器比较默认与明确选装结果，不能证明实机层工作。原生 Java 已对 Google Android 35 平台 SDK 编译；完整 Expo APK、系统 UI 与设备出片须在集中验收另行记录。

真机请用**无隐私内容的测试页面**逐项核验：
- 默认构建没有投屏权限/服务；选装后 Android 13+ 拒绝通知、取消系统录屏窗口分别返回失败，不留片段。
- Android 14+ 手动选择一个测试应用，再单独测全屏；可看到持续通知，无声音。切换到合成测试画面，停止后从 `clip.uri` 播放，核对显示内容、时长和旋转。
- 分别测试通知停止、应用按钮、时长到期、锁屏/系统撤销、快速连续点击、进程退出；未完成文件不得作为成功；再开一次须重新由人同意。
- 清理片段验证不能删除其它文件；不读取、记录或上传真实用户屏幕。不将模拟器、构建或源代码计为实体机验收。

官方依据：[Android MediaProjection](https://developer.android.com/media/grow/media-projection)、[mediaProjection 前台服务及授权顺序](https://developer.android.com/develop/background-work/services/fgs/service-types#media-projection)。
