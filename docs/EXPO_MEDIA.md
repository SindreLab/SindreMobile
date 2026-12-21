# Expo 原生媒体（按需启用）

Android/iOS 只在需要媒体的 Expo 宿主安装官方库。默认 SindreMobile、Taro、H5 和微信入口不引入 Expo，也不增加移动宿主默认麦克风权限。

1. 在自己的 Expo 宿主执行 `bun expo install expo-audio expo-video expo-file-system`。本切片对齐原生 CLI 的 Expo 58.1.4 / RN 0.88.2，验收固定 `expo-audio 58.0.12` 和 `expo-video 58.0.14`。只需要音频时可不装视频模块，反之亦然。
2. 复制 [宿主绑定](../examples/expo-media/binding.js) 中所需的部分。业务仍使用 `audio.record()`、`audio.stopRecording()`、`audio.play(uri)`；视频用 `<VideoPlayer src={...} />`，支持打包资源或 URL。默认不自动播放、在后台继续处理、开启画中画或投屏。
3. 要录音，在应用配置加入 [最小插件配置](../qa/expo-media/app.json) 并重建原生包。不需要录音时默认不启用 Android `RECORD_AUDIO`，也不用索要 iOS 麦克风；按产品实际用途声明即可。参考 [Expo 音频](https://docs.expo.dev/versions/v58.0.0/sdk/audio/#configuration-in-app-config) 和 [Expo 视频](https://docs.expo.dev/versions/v58.0.0/sdk/video/#configuration-in-app-config)。

**录音从明确点击开始。** 用户拒绝不创建录音器；权限窗未结束可以取消。后台与音频服务重置取消正在录制的内容，不自动恢复。录音到时或用户停止后，必须收到原生成功事件并确认文件非空，才返回临时 `Clip`；结束后可调用 `release()` 删除这一个录音。取消不替换前一段成功录音。适配只访问自己的缓存路径，不扫描媒体库、相机或其他录音。一次只播或录一种音频，避免争抢原生音频会话。共享全局音频会话的应用应由同一个宿主管理媒体模式。

**原生 SDK 约束：** 直接创建录音器封装在 Expo 适配内部，按锁定版本的官方导出类型验收；升级后需重新跑这一份测试。产品不把 Expo 私有字段、权限桥或内部构造器暴露给业务。裁剪、视频录制、后台媒体和专业音频处理不在本切片。各端用法：[H5 / 微信](P0-media.md)。

## 复现

```sh
(cd qa/expo-media && bun install --frozen-lockfile)
node --test tests/expo-media.test.mjs
node qa/media-expo.mjs
```

Expo 依赖锁在独立的 `qa/expo-media`，默认应用模板不会复制或安装它们。脚本用自己的临时 Expo 宿主，从同一个示例生成 Android/iOS Hermes 字节码与 Gradle/Xcode 工程，核对正式模块、原始源码、合成视频和权限；不是 APK、Simulator 安装或手机测试。设有中文权限文案且不添加后台音频模式。需要检查生成工程时，使用日志中的 `work` 路径，其下 `app` 是完整临时宿主；不动现有生产应用。手机试听、首次系统权限弹窗、通知/电话打断和麦克风录音须另做真机验收，例程不会主动打开真实设备。
