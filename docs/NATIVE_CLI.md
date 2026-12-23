# P0：同一份项目手记的构建和设备验收

业务只维护 [一份页面](../examples/field-notes/pages/index/index.tsx)。微信/H5 仍用 Taro；Android/iOS 用本地 Expo/React Native。原生工程按次生成，不用 WebView，不要手动维护两份页面或第二套颜色。公开子路径从 SDK 的 exports 中读取，平台特有模块选择原生入口；新增模块不必改宿主模板。通用入口为 .ts 而原生入口为 .native.tsx 时，请在 exports 显式给出 react-native 条件，不能依赖 Metro 跨扩展名的隐式优先级。当前未发布 npm 包。

## 构建

Node 22.18+，Bun 1.3.14。由源码创建项目；要用自己的应用名称和标识，可以编辑生成项目中的 templates/expo/app.json。默认标识只用于本地试用，不用于上架。 create 只复制选定的「项目手记」业务示例与必要配置，不携带其他示例、node_modules、临时产物或 .env 文件。

    node cli/index.mjs create MyApp
    cd MyApp
    bun install --frozen-lockfile
    bun run doctor
    bun run build weapp           # dist/weapp
    bun run build android         # dist/android/app-preview.apk
    bun run build ios             # dist/ios/<应用>.app
    bun run build all             # 另含 H5；各端独立尝试，任一失败返回非零

| 目标 | 本机条件和输出 | 边界 |
|---|---|---|
| Android | JDK ≥17、Android API 37、Build Tools 37.0.0、NDK 27.1.12297006、CMake 3.22.1。Gradle 由固定模板选择。默认 arm64-v8a；需要 x86_64 模拟器时设 SINDRE_ANDROID_ABIS=x86_64，也可用逗号分隔两种。 | APK 有内置 JS 和标准调试密钥签名，不需要 Metro，不是上架包。CLI 不安装工具、启动模拟器或替你连接手机。 |
| iOS | 需要 macOS、Xcode ≥26.4、iOS Simulator SDK 和 CocoaPods。使用本机架构验证 Mach-O。 | 无商店签名、没有设备描述文件，只能用于 iOS Simulator；不是 IPA。CLI 不登录 Apple 或启动模拟器。 |
| 微信 | 微信开发者工具安装后可从项目根导入；生成目录为 dist/weapp。 | 使用自己的已授权 AppID、已有真机和合法 HTTPS 域名。游客 AppID 下编译不能作为发布、扫码或设备验收。 |
| H5 | 不需要原生工具；复制 dist/h5 可运行预览。 | 本例 H5 无扫码，留手工输入。 |

原生首次仅按模板的冻结锁安装独立 JS 依赖，H5/微信不安装 Expo。Android SDK、Xcode、CocoaPods 必须提前准备；真实缺项不会静默跳过。原生编译可能正常下载 Gradle/Maven 或 CocoaPods 已公开的锁定依赖，不登录 Expo、不使用 EAS、不申请证书。环境不对时失败；构建报告写到 dist/compatibility.json，本轮未生成产物时不把旧文件当成新包。已标记的上次产物只在新产物核验通过后替换。

默认示例 HTTPS 地址和 H5/微信一致；可设置 SINDRE_FEED_URL 为不含任何凭据、已经获批的公开接口。状态读取/请求不要偷带用户身份；编译镜像等开发环境配置不进入运行时。在原生工具就绪的隔离主机，可以直接运行原生 build 命令，不必先安装 H5/微信依赖。

## 回归和证据分层

- 在模板目录执行 bun install --frozen-lockfile，再从仓库根执行 node qa/native-bundles.mjs。检查 Android/iOS Hermes 字节码引用同一份 42 行业务页，包含真正的原生适配层且只加载一份 React；同时验证两种官方工程确实生成。此检查不制造 APK/.app。
- 独立 GitHub Actions 分别调用真实 Android/iOS CLI，核验内置 JS、包名、架构和签名边界；iOS 有 Simulator 时另外尝试安装启动。构建、进程存活、页面交互和真机属于不同证据。
- 记录快照：本地 Node 与 Bun 22/22、TypeScript 通过；同一次 build all 中 H5/微信已实编并检查产物，Linux 机缺少 SDK 时 Android/iOS 返回未构建，未把模板或 JS 包算作安装包。[正式 Android CI](https://github.com/SindreYang/SindreMobile/actions/runs/50811636300/job/156810997961) 已通过用户 CLI：Gradle 出包 6 分 30 秒，arm64 预览 APK 为 20,846,352 B，核验包名、内置 JS、DEX、架构以及调试签名，未安装手机。 [同一提交的 iOS CI](https://github.com/SindreYang/SindreMobile/actions/runs/50811636300/job/156810998278) 在 Xcode 26.6 生成无签名 arm64 的 SindreMobile.app，核验 Mach-O 模拟器平台和 1,518,542 B 内置 JS；真正安装到 iPhone Simulator，启动后进程仍存活 8 秒。此项未检查画面或触控。微信手机授权、原生手机以及原生界面截图待验。

## 设备和扫码验收

微信使用标准扫码。默认原生包给同一手输路径；Android/iOS 可按[相机与相册](CAMERA.md)装入可选宿主，仅点击后启用相机。原生未接入网络状态时返回不支持，不发送探针或阻止照常请求。只编译或模拟微信接口不能通过真机门槛。请使用自己的小程序和设备，不用真实订单、个人资料或可访问链接作为二维码文本。

1. 用已授权的测试 AppID 在微信开发者工具导入项目，保留合法域名校验。打开后用微信的真机调试功能进入同一页。只记录基础库、设备系统、实际 HTTP 结果，不记录 AppID、账号、拍摄画面或扫描内容。
2. 保持未授权状态首次点击「扫码填入」，由本人在手机上处理系统弹窗；授权后扫人工准备的文本二维码（如 QA-204），确认编号自动填入且不发送到列表接口。另在权限中撤销，回页面后点击并拒绝；应显示可操作的手输替代，原编号不变。取消应无重复提示且能再次操作。
3. 检查请求 200/失败后重试、输入不丢、浅深/窄屏和真实按压；分别记录哪些是微信开发者工具预览、模拟器和手机实测。待验证的格子保留，不用构建报告推断。

[微信扫码 API](https://developers.weixin.qq.com/miniprogram/dev/api/device/scan/wx.scanCode.html) · [微信开发者工具 CLI](https://developers.weixin.qq.com/miniprogram/dev/devtools/cli.html) · [Expo 本地构建](https://docs.expo.dev/guides/local-app-overview/) · [Expo 58 版本矩阵](https://docs.expo.dev/versions/v58.0.0/) · [RN 平台文件解析](https://reactnative.dev/docs/platform-specific-code)
