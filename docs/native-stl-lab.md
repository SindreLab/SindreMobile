# 原生 STL 三维试验（未启用为默认功能）

默认的 Expo / 小程序项目不安装任何三维引擎。原生未注入后端时，`ThreeViewer` 仍显示暂未开放；H5 继续用原来的三维查看器。试验仅渲染仓库合成的 768 面偏心衬套（无临床或账号数据），不访问网络或设备文件。

按 [Expo SDK 58 的 GLView](https://docs.expo.dev/versions/v58.0.0/sdk/gl-view/) 与 [Three WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html) 文档，试验锁 Expo GL 58.0.4、Three 0.185.1（同 H5）和原生 CLI #4 的 Expo 58.1.4。用原有 [STLLoader](https://threejs.org/docs/pages/STLLoader.html)；不引入 WebView、Fiber/Drei 或第二个几何解析器。

- 业务继续调用 `<ThreeViewer src={stlArrayBuffer} />`。试验宿主只配置一次 `<NativeGraphicsProvider three={ExpoStlPreview}>`；需要二维可同时保留 `svg` 与 `path`。
- 试验适配器所在目录为 `qa/fixtures/native-stl`。它渲染已加载的 STL 字节，支持单指拖动和旋转／复位按钮；没有持续动画循环。文件大小上限默认 4 MiB。未连接真实设备，不宣称大模型、原生网络导入或专业工作室能力。
- Android SDK 58 的发布构建默认启用 R8；此版本的 Expo GL 会在构造原生视图时崩溃。[Expo #51948](https://github.com/expo/expo/issues/51948) 与本试验的纯 GL 负对照均复现。只在 Android 试验宿主按 [Expo 上游修复 #51951](https://github.com/expo/expo/pull/51951) 保留反射构造器与 JNI `flush()`，不关闭 R8、不修改默认模板。
- 完整验收分开记：实际 Hermes（环境和依赖检查）、APK／模拟器 .app 出包、真实运行截图。模拟器系统主题信号只驱动隔离 iOS 测试样例的应用内角度变化，不自动同意系统弹窗，不计为手机按压。Android 如有隔离模拟器，依次验二维、独立 GL 清屏、STL、旋转／复位及返回二维，每步走实际按钮；失败保留首次未通过阶段的原始截图、只涉及试验包的进程退出信息和应用日志。托管 runner 仅使用已有 KVM 权限；没有权限则只记录 APK 和未运行原因，不尝试修改权限，也不计通过。镜像安装、连接或开机失败时，Android 验收也会失败，已有 APK 不能代替运行结果。

```sh
# 使用当前检出的项目原生 CLI（已集成 #4）
node qa/native-graphics.mjs . bundle dist/stl-bundles stl
node qa/native-graphics.mjs . ios dist/stl-ios stl
EXPO_PUBLIC_SM_STL_ANDROID_STEPS=1 node qa/native-graphics.mjs . android dist/stl-android stl
```

Android 验收默认使用 GitHub 托管 Linux。若默认环境没有 KVM，可在仓库的 Actions 变量中将 `SINDRE_STL_ANDROID_RUNNER` 设为 `dedicated`，仅选择标签为 `sindremobile-android-kvm-ephemeral` 的一次性 Linux runner。该 runner 需预装下列工作流校验的 Android SDK、JDK 17，且账号原本就能读写 KVM；不要接实体手机或复用生产宿主。每次验收独立创建 AVD，并验证其身份后才能操作。

三个命令只给实验宿主装可选插件，不改仓库根包或默认模板。请查看 [独立 CI](../.github/workflows/p0-native-stl.yml) 中实际的旋转与复位像素、降级状态和截图。本试验不将三维设为默认，也不构成发布或真机验收；未注册后端的平台继续保留明确降级。
