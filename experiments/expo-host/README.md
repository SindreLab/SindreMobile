# Android / iOS 原生候选：项目手记

这是 P0 对照实验，**不是已可发布的原生应用**。示例直接导入 [微信/H5 的同一页面](../../examples/field-notes/pages/index/index.tsx)，不复制页面、不使用 WebView。这里的实验依赖和产物均不进入主包或生成项目。

## 为什么另测 Expo

| 路线 | 实际版本和证据 | 意义 |
|---|---|---|
| Taro 4.3.3 + 原生壳 | [原生适配层](https://github.com/NervJS/taro/blob/v4.3.3/packages/taro-rn/package.json) 有 22 项 peer，要求 React ^18、RN ^0.73.1、Expo ~50.0.0。[官方配套壳](https://github.com/NervJS/taro-native-shell/blob/v0.73.0-15/package.json) 的 18.2 / 0.73.1 / ~50.0.2 三项满足约束。 | 兼容性实验，不把 [已过官方支持期的 RN 0.73](https://reactnative.dev/blog/2024/10/23/release-0.76-new-architecture) 直接选为长期生产宿主。未安装或编译这套旧壳。 |
| Expo 58 原生壳 + Taro 微信端 | [SDK 58 矩阵](https://docs.expo.dev/versions/v58.0.0/) 对应 React 19.3 和 RN 0.88；[官方空模板](https://github.com/expo/expo/blob/sdk-58/templates/expo-template-blank/package.json) 固定 RN 0.88.2。本探针锁 Expo 58.1.4 / React 19.3.0 / RN 0.88.2。 | 这三项直接套入上行 Taro peer 会全部不相容，所以原生编译独立，不强制安装冲突的 peer。只有平台控件和传输入口用适配器。 |

**共享的是真实业务。** 页面代码、取数 Hook、响应解码、错误和扫码降级沿用主实现。原生采用系统控件、原生安全区、系统浅/深色，默认配色构建时直接读共享 CSS token。暂未接原生相机，不会无故申请权限，手工录入保留。

## 在仓库的这个实验目录执行

```sh
bun install --frozen-lockfile
bun run bundle:android
bun run bundle:ios
bun run check:bundles
bun run check:hosts
```

- 推荐 Node 22.18+ 或当前 24 LTS、Bun 1.3.14。初次仅安装 JS 工具。后续可设置 `EXPO_OFFLINE=1`、`EXPO_NO_TELEMETRY=1` 以离线执行，不需要登录 Expo、EAS 或签名。
- 两个 `bundle` 用 Metro + Hermes 保存各自平台字节码和 sourcemap。`check:bundles` 检查生产 HBC 和真实页面、原生控件、原生传输路径，阻止意外把 Taro 打进 RN 包。
- `check:hosts` 只在它自己新建的临时目录从 **Expo 自带模板**离线生成 Android Gradle、iOS Xcode 工程，检查后收起；不会改现有客户端、申请权限或进行安装/签名。
- **JS bundle ≠ APK/IPA，生成工程 ≠ 已安装、已运行**。Android 下步需要实际 SDK、对应 JDK/Gradle、设备或模拟器；iOS 需要 macOS/Xcode、CocoaPods、模拟器或授权设备。两端需分别从应用入口操作，实测网络/取消、键盘、长列表、深浅色、安全区、退出/恢复、权限及扫码。

## 本次实测（仅此实验环境）

- Linux / Node 24.24.0 / Bun 1.3.14，原生实验目录的 JS 依赖约 383 MiB，未安装 Android SDK、Xcode、CocoaPods。H5/小程序的依赖及构建未作改动。
- Android：Metro 611 模块，6.69 秒（有缓存的一次样本），Hermes 字节码 1,223,644 B；iOS：613 模块，8.33 秒，1,219,708 B。不是下载大小或手机启动耗时。
- 两端的 sourcemap 中均找到了 Git 页面 `a5ff1191` 对应的同一份 41 行源码，并与磁盘源码逐字节匹配；原生 UI/网络/扫码适配来源也逐字节匹配。两个包均未捎带 Taro 运行时。
- 首轮从官方随包模板生成 Android Gradle 工程与 iOS Xcode project/Podfile；随后 Android debug APK 已通过下方独立验收。iOS 第一次未过依赖预检；第二次由 Xcode 成功生成未签名 Simulator .app，但最终机器码架构校验未通过。两端皆无手机安装或交互成绩。
- 上述体积、时间是这一候选的单次记录，不是推荐门槛。可重跑 `check:bundles` 查看本次字节数与散列。

## 是否采用

只把本实验作为选型证据。接受这一路线前需要消除 Metro 的实验性传输别名，将平台选择正式归位到 SDK 适配层；在真实 Android/iOS 上拿到同一示例的可重现安装与交互证据，再决定是否接入主 CLI。目前根目录的原生状态仍是“未构建”，不会把 JS 字节码当安装包。

## Android debug 验证边界

以 [RN 0.88.2 的版本清单](https://github.com/facebook/react-native/blob/v0.88.2/packages/react-native/gradle/libs.versions.toml) 为准：构建平台 API 37、Build Tools 37.0.0、NDK **27.1.12297006**；Expo 随包模板的 wrapper 是 Gradle **9.4.1**，与 [AGP 9.2 / JDK 17 要求](https://developer.android.com/build/releases/agp-9-2-0-release-notes) 一致。不要把 runner 默认 NDK 27.3 当作 27.1。

[官方 Ubuntu 22.04 镜像](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2204-Readme.md) 有 API 37、Build Tools 37、JDK 17 和 CMake 3.22.1，但没有对应 NDK。[r27b 官方表](https://github.com/android/ndk/releases/tag/r27b) 的 Linux 压缩包是 **663,976,775 B**；解包占用另计。[公有仓标准 Ubuntu 配额](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 为免费 4 核、16 GB RAM、14 GB SSD，非 larger runner。

[独立的一次性验证配置](../../.github/workflows/p0-android-debug-once.yml) 仅在本实验分支的指定提交条件触发，最多 45 分钟。安装前检查三个路径至少 12 GiB 可用空间；缺工具即停止。尽量复用镜像，唯一允许新增的平台组件为 `sdkmanager "ndk;27.1.12297006"`，不代为确认许可。JS/Maven/Gradle 依赖正常下载；禁用 Gradle 自动补装 SDK，只构建 arm64-v8a 标准 debug，再核 APK 文件、包名、debug 标志、签名有效性、DEX/本地库及大小摘要。**不上传 APK、不写远端构建缓存、无商店签名或 Expo/EAS 登录，不代表手机测试。** Debug 运行通常需要 Metro，不能用它代表离线生产包。

**实测结果：** [Ubuntu 标准 runner 实际作业](https://github.com/SindreYang/SindreMobile/actions/runs/50642185493/job/156264638303)（候选 `002d4ca`）中，正式 Gradle `:app:assembleDebug` 用时 **5 分 27 秒**，198 个任务全部实际执行。APK **47,682,778 B（45.47 MiB）**，包名 `dev.sindremobile.probe`，debug 标志及标准 APK v2 签名通过；包含 DEX、Manifest、**17 个 arm64-v8a 原生库**。下载前可用约 85.6 GiB，安装后的单个 r27b 占 2.0 GiB。此作业未上传任何 artifact，未安装/启动模拟器或真机；摘要属于这一临时 debug 签名构建，不是 Release 校验值。

已有相同工具链的 Linux 主机可以在本实验目录执行：
```sh
bun install --frozen-lockfile
CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 node node_modules/expo/bin/cli prebuild --platform android --no-install --template "$PWD/node_modules/expo/template.tgz"
bash android-debug-check.sh ndk && bash android-debug-check.sh project
(cd android && ./gradlew --no-daemon --no-build-cache :app:assembleDebug -PreactNativeArchitectures=arm64-v8a -Pandroid.builder.sdkDownload=false)
bash android-debug-check.sh apk
```

### iOS Simulator（.app 已编译，产物架构尚未独立核验）

[Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) 要求 Xcode 26.4+；[标准 macOS 26 镜像](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md) 的 20261207 清单有 Xcode 26.6、CocoaPods 1.17.0 和 iOS Simulator SDK。已[复核](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md)镜像为 arm64/M1、Ruby 3.4.13、CocoaPods 1.17.0，满足[官方 Gem 要求](https://rubygems.org/gems/cocoapods/versions/1.17.0)。仅在已装这些工具的 macOS 上从本目录运行；脚本从生成的 workspace 复核应用 scheme。[一次性 CI](../../.github/workflows/p0-ios-simulator-once.yml) 只使用公有仓免费的 `macos-26` 标准规格，最多 45 分钟；核对硬件/工具、磁盘和六个公开链接，只编译通用 iOS Simulator 的 Debug `.app`，不启动设备，不接证书，不生成或上传 IPA。`xcodebuild` 成功也不算真机交互通过。

官方 RN 0.88.2 和 Hermes 260318099.0.5 的 core、dependencies、Hermes 三件各有 debug/release 两档。独立 HEAD 验证六档合计 **261,743,897 B（249.62 MiB）**，CI 先逐项复核尺寸。Expo 的冻结 npm 依赖内已含 11 个模块预编译包（44,104,710 B），不另装 Xcode、SDK、Ruby 或 CocoaPods。其余 Pods 元数据、依赖和编译临时容量另计；前置检查至少 12 GiB 可用空间。
**首次预检没有生成 `.app`。** [标准 macOS 作业](https://github.com/SindreYang/SindreMobile/actions/runs/50643602729/job/156269094715)（`f8cef4b`）成功核对工具与约 96 GiB 可用空间；但该 runner 对公开 RN core Debug 的元数据探测未取得可用的长度，最后一个端点返回 HTTP 403。此前的公开 Windows 网络上这六个 URL 实际均返回 HTTP 200。不能据此判定 CocoaPods 本身失败，或断言文件不存在；项目依赖安装、Xcode 编译、启动和签名步骤均未执行，CI 未上传 artifact。没有改用私有镜像。独立 Windows 对同一官方仓同一文件复核：默认 curl HEAD 是 200；默认 Python urllib HEAD 是 403。唯一一次定向复验因此采用[上游 Pod 自带的行为](https://github.com/react/react-native/blob/v0.88.2/packages/react-native/scripts/cocoapods/utils.rb#L879-L895)：标准 `curl -I -L`、正常公开仓，不携带额外身份或请求头；逐项对比已确认大小，遇首个 403 立即停，不自动重试。

**第二次的实际结果：** [macOS 作业 50644079239](https://github.com/SindreYang/SindreMobile/actions/runs/50644079239/job/156270636243)（`14f97f5`）使用相同公共仓和上游默认 curl；六件体积比对、冻结依赖、CocoaPods 都通过。Xcode 在 4 分 19 秒内完成 Debug / iphonesimulator 的 `** BUILD SUCCEEDED **`，限定 `CODE_SIGNING_ALLOWED=NO`。后验脚本已找到唯一的 `.app`、读到 `dev.sindremobile.probe` 与 `iphonesimulator`、检查无 embedded.mobileprovision，且执行文件存在。**整个作业仍为失败**：先前的 `lipo -verify_arch arm64 <文件>` 把路径误当成另一架构，之后的 `vtool`、产物体积也未执行。这里修正为 `xcrun lipo "$app/$name" -verify_arch arm64`。没有再次编译，没有上传产物，也没有启动模拟器、真机或做商店签名；不能把这次记录称为完整原生运行或架构检查通过。

下面是在工具已备齐的 Apple 主机上的复现方法；若保留了同一份未变产物，可直接走最后一行验证，不重新编译。

```sh
bun install --frozen-lockfile
CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 node node_modules/expo/bin/cli prebuild --platform ios --no-install --template "$PWD/node_modules/expo/template.tgz"
(cd ios && pod install)
export RUNNER_TEMP="$(mktemp -d)"  # 验证保留的产物时用原有 RUNNER_TEMP
bash ios-simulator-check.sh build
bash ios-simulator-check.sh verify
```
