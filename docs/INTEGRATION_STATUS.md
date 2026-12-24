# SindreMobile 原始文档合包清单

依据主线 3386c698c91bb41fa060f2b5526409f0c64051cd 的 27 份 docs 原始 Markdown 及根 README/AGENTS（合计 29 份），不是按 PR 数量计进度。原始需求：先一次性全部实现，在验收。各功能分支的开发自检与历史构建不能替代本合包提交的集中验收，不据此判定产品完成。

## 候选与锁
| 范围 | 合包输入固定提交 |
|---|---|
| 原生 STL 试验 | #18 2029c2c4d25ba1b87245795eef293b6f3eb5071c，Linux KVM/iOS runner 缺口 |
| AI | #26 157db90d966d0c8d5198fdcb3529caafead37cce（OCR、文档扫描、抠图、降噪、服务网关） |
| 硬件系统 | #27 cb4a6867ae53da7da751850058b2e7de24174d80（批量权限、设置复检、应用内辅助操作） |
| 图形 | #28 72dd8d41d62b01e8c6a4b913749c4700ba1fa481（公开图片和二维码） |
| 模板和业务 | #29 8d8dd995f5b329cb34550949577f995857d56b02（账号切换竞态修复） |
| P1 文件网络 | a8b6c6de941f8c849fc8a21d63feb745b1d3ad3e |
| P1 后续 §文件数据库/网络流 | #30 6d0e334abb9cc51d8c0f14c0f7aade38e0351b51 及后续 aeec26d8ae0ca31ef3a51070f7a1ddd888dfbca8；为 P1 的连续父子提交，仅取最终头 |
| 设备互联 | 2058eb009e6a53cb51fa0b978d1f6973c3e0e30b |
| UI | 734cf3eb6b2348df6d634cc578659f2c2ac08d29 |
| 媒体 | a2a7055a298a02d4974b255f53028f29cb8aaaa5 |

范围说明：下列“已实现”均指能从对应**候选源码**找到真实调用路径；可选原生宿主须另外安装配置。不合并到主线前不当作主线已支持，未验证的平台不当作真机已支持。

## 原始文档逐项核查
| 原始文档 | 可见实现及候选路径 | 仍未满足/证据边界 |
|---|---|---|
| README.md | SDK 跨端结构、可编辑业务模板、可插拔硬件/AI/通信、统一媒体，#18/26–30/UI/媒体/LAN | 本集成源码不等于生产Release；真实三端用户体验和物理设备仍必须独立验收 |
| AGENTS.md | 主线统一 Result/能力日志、退出清理、CLI 42行 field-notes、候选模块按需装载、共享 UI | 全量一次构建和截图、权限/异常/不支持、三端实体机、独立视觉评审、合包后依赖审计尚缺 |
| docs/AI.md | #26：8类视觉 Tasks、4 trackers、图像/文本/音频任务、ASR/TTS、模型缓存校验下载预热移除注册、OCR/文档扫描/抠图/降噪及明确授权的服务网关 | 微信无等价 MediaPipe 桥；手机权限、持续跟踪性能/耗电、真实权重与各端截图待验；LiteRT/LiteRT-LM 后期评估 |
| docs/AI_CLASSIFIER.md | 已合 H5 MediaPipe 单图分类；#26 扩展模型台账、native/language/audio | 不默认联网/云，用户预装许可权重；GPU/native/小程序不能外推 H5 实测 |
| docs/APP_SECURITY.md | #27 app 应用动作/biometric；#29 app 自锁、privacy、vault、完整性和宿主认证 | Android 截屏保护、iOS 后台预览保护区别；不保证阻止 iOS 截屏，不提供任意查询安装/卸载其他 App；无真实证明服务/真机验收 |
| docs/APP_TEMPLATES.md | #29 12类可编辑模板+订单服务、业务页面/分页/表单/地图/设备/会员和 CLI | 本地合成业务、第三方支付/真实地图/部署不可冒充；最终生成/构建/三端截图/用户审美未验 |
| docs/ARCHITECTURE.md | 主线 Expo RN+Taro 平台隔离、CLI、createClient/HTTP；P1：写请求/上传下载；#30 文件/数据库/流通信；UI主题 | 不同平台能力明确，微信 PATCH 不假装支持；正式合包需核 exports、原生模板、锁、三端兼容报告 |
| docs/BLE_GATT.md | #27 原生 BLE GATT 和配对入口，微信原有 GATT；属独立连接、读写订阅 | H5 无 Web BLE 不等真机；Android/iOS系统配对条件与设备协议真机未验 |
| docs/CAMERA.md | #27 CameraHost 默认 Expo CLI，主线微信官方扫码/拍照/录像/选图，媒体实时预览/帧 | 原生相册扫码、连续扫码及补光已接入；H5 原有扫码不可用（OCR 不是码制识别）；各端相机权限/实体设备待验 |
| docs/COMMON_APIS.md | 各候选共同覆盖文档高频及大部分扩展：硬件/媒体/系统/权限、存储、安全、应用、AI 图形、通信 | 可选系统能力、平台差异和 BLE/USB/NFC 真机，候选名不等已实现；后续 SDK/系统集成扩展需真实需求/开放接口 |
| docs/CONNECT.md | LAN：mDNS/Bonjour/NSD、WebRTC 受控配对、聊天/文件/群聊/扫码分页、剪贴板、RAM短续传、LocalSend v2.2 接收引擎 | Android/iOS 默认前台同协议 HTTPS 收发已接入，授权和双向身份确认；官方 LocalSend 双实体机、跨进程续传、BLE真触碰未验；JVM↔Node 双方向各13,104,273 B，SHA-256一致；Swift源仅语法通过；后期评估 SindreLink 及屏幕共享音视频、Google Nearby可选 |
| docs/EXPO_MEDIA.md | 主线官方 Expo Audio/Video +媒体分支可绑定音频/可见播放器、相对电平、可选 Nitro 编辑器、CameraView | 需原生宿主、配置及实际重编，不是 Expo Go；实体机编码、权限/中断待验 |
| docs/FILE_TRANSFER.md | 主线微信/H5；P1 Expo 文件系统上传下载、tus 可选；#30 file.read/readText/preview/ZIP | 通用 Range+强ETag断点续传已实现，显式保留局部文件；大文件/外网域名/真机仍待验，tus上传不等下载续传 |
| docs/HTTP_REQUEST.md | P1 原生写方法、幂等控制；原有7方法H5、6方法微信；#30 Websocket/SSE/MQTT选配 | 真实分块流式POST（成熟EventSource parser）已接入；真实生产服务/微信合法域名/设备待验 |
| docs/LAN_PAIRING.md | LAN 原生Bonjour/NSD、微信mDNS、手动/扫码与显式配对，保留安全边界 | 无GMS/国内网络真实双设备+授权AppID待验 |
| docs/LOCAL_TRANSFER.md | 已合 #19 LocalSend 受控发送协议；LAN 补 HTTPS 接收引擎/每文件同意/取消及WebRTC直接传输 | Android/iOS 前台同协议 HTTPS 选择文件流式发件及落盘收件、Node选配HTTPS宿主已接入；官方第三方客户端跨设备互操作未验 |
| docs/LOCATION_SYSTEM.md | #27 地理/系统动作、定时通知/计时/日历联系人等；主线前台定位分享 | 系统设置、来电、权限和定位需实机；Web平台限制严格按语义降级 |
| docs/MAP_LOCATION.md | #29 WGS/GCJ/BD 坐标契约、地理编码/搜索/路线/附近、导航及前台输入围栏；可配置高德服务器 | 真实高德商户/密钥、实际轨迹/地理围栏、无GMS Android/iOS/AppID待验；前台坐标不冒充后台围栏 |
| docs/MEMBERSHIP.md | #29 认证/账号更新/重置、会员中心/权益/订单/用量/会话、付款/订阅恢复/取消服务端契约；微信 requestPayment 宿主 | 注入真实受控服务/商户票据；生产交易、退款、IAP/支付宝/华为付费通道不冒充成功；历史模拟不替代验收 |
| docs/NATIVE_CLI.md | 主线一键 create/doctor/build/兼容报告；#26可选AI stage 模块；#29 CLI 模板；#27/LAN 需合并 Expo配置 | #18 Android KVM缺属实体环境；iOS无正常runner时未验；三端统一生成+设备运行和实际签名发布后续；先合包避免逐个跑 CI |
| docs/NATIVE_HTTP.md | P1 将实验只读扩展为显式幂等原生写、Expo文件流、明确错误 | 合包后内容更新不应继续写“所有写都不支持”；真实端对端跨设备网络待验 |
| docs/P0-media.md | 主线音频录放、视频控件；媒体分支真实暂停继续/电平、AudioRecorder、video.play、波形、视频裁剪/压缩/截图/本地流 | H5开发实测，微信电平与程序化任意裁剪无同义接口，明确降级；原生绑定/编解码/手机权限/三端截图待验；远程音视频直播不是本地捕获 |
| docs/P0.md | 主线项目手记、#27默认原生扫码、UI分支共享主题/控件、无需额外CSS | 实际三端统一源码、用户权限、真机响应和美审尚未做完整 |
| docs/P0_LIFECYCLE_NOTIFICATIONS.md | 主线生命周期/立即通知；#27定时通知和闹钟、后台计时器、原生系统动作 | Android/iOS后台限制、真实响铃/时区/重启、微信不支持本地系统通知需实机验证 |
| docs/P1_STORAGE.md | 主线原生普通/安全存储；#30 SQL、文件/备份/恢复；#29离线草稿和冲突 | 事务同步与服务端显式确认已提供，接入业务须配置同步服务；原生密钥生命周期和备份策略/卸载待验，显式备份不包括安全密钥 |
| docs/ROADMAP.md | 各候选模块按范围提供；P0–P3阶段不能由合并个数推定完成 | 长期按需评估项和实机门槛分开列明，未声明全部硬件扩建 |
| docs/STRUCTURE.md | 业务分目录、模块公开入口、按需宿主；无新空壳目录 | 合包需实核跨端根 exports、条件解析、CLI及文档路径；P3 optional 目录不提前堆叠 |
| docs/WIRELESS.md | #27 BLE GATT、系统配对、设备控制；主线 Wi-Fi、权限/返回复检；硬件代理续补 | Android客户端直接指定WiFi受OS策略、iOS权限，设备真机测试；不自动拒绝/授权循环 |
| docs/graphics.md | #28 图像标注/测距/裁剪组合、撤销重做、图表、STL数据副本、H5测量/WebGL1 WX/Expo GL测量；#18试验原生渲染 | 真机Android/iOS/微信AppID；真正牙模加载、帧率内存基线；有限 STL 网格变换≠任意拓扑CAD编辑；优先合保两套 native 源码 |

## 支持边界与验收记录

- 系统辅助自动化严格限于已提供的应用内可见操作；跨应用 Android AccessibilityService、系统录屏和特殊硬件（红外接收、UWB、LiDAR、专业设备 SDK 等）按开放 API、设备及合规分发条件另行实现，不伪造成功，不默认请求敏感权限。
- 后期按需评估项目（SindreLink 移动跨网、Google Nearby Connections、LiteRT-LM、屏幕共享、音视频通话等）不能和当前明确能力混为一谈；已有 SindreLink 受控路由入口不代表装好了移动 VPN。
- 三端功能不等同：微信 MediaPipe 原生桥、微信实时录音电平和某些文件裁剪无已验证的同义宿主；原生文件烘焙标注需解码像素或明确宿主。H5/微信不提供全部系统级权限，绝不把提示包装为成功。
- 真实账号邮件、支付、地图、云模型及同步服务由业务方按明确协议和实际授权配置。测试回执、合成数据、受控回环不代表外部服务生产环境已验。
- 历史 Android KVM / macOS runner 缺口不自动转换成通过。最终正式 CI、三端截图和实际物理设备操作需要分别记录具体提交、任务和原始证据。

### 本次合包前开发证据

本地候选归并前各分支已固定提交，开发单测、浏览器和本地回环通过不代表正式集中回归。合并重叠后的 Bun 1.3.14 锁已统一生成，根冻结依赖安装成功；根公开出口文件存在性及共享 TS 语法检查成功，旧 CLI 合同与新 QR、相机宿主、图片工具、可见视频播放定向回归 18 / 18 通过。当前云端共享资源不足令全量严格 TypeScript 进程返回 137，必须在独立 runner 完成正式严格类型构建。实际产品级视觉审核、三端（Android、iPhone、微信 AppID）真实照片/扫码/硬件/局域网文件以及原始病例性能仍需实测。

### 首次集中验收（候选 fcc9e3b）

- [实际 H5/微信构建、视觉与本地媒体](https://github.com/SindreLab/SindreMobile/actions/runs/51494852162/job/159139215386) 通过，保存 [原始证据](https://github.com/SindreLab/SindreMobile/actions/runs/51494852162/artifacts/17730089260)。Chromium 159：390×844、320×740；按钮实际按压缩放 0.9784 / 下沉 1.07993 px，按钮高度48px；PNG 裁剪64×48、JPEG 压缩100×50、二维码132×132、原图不变；真实非关键帧视频截取1.25s、保留音轨、静音去除音轨、虚拟相机640×480。WebGL1 合成768三角面旋转差17,467像素，复位差0，测距标记两点。均不是物理手机或真实AppID运行。人工检查原图发现确认弹窗偏至左上角，修订后加入实际中心坐标与安全间距验收。
- [Android 默认原生 APK](https://github.com/SindreLab/SindreMobile/actions/runs/51494851955/job/159139213125) 构建成功，实际编译同协议 HTTPS Kotlin/Java 模块；[JVM↔Node](https://github.com/SindreLab/SindreMobile/actions/runs/51494852162/job/159139215512) 双方向各13,104,273字节、同意后读取及错误摘要清理通过，不代表跨设备实测。
- [共享严格 TypeScript 首次门槛](https://github.com/SindreLab/SindreMobile/actions/runs/51494851956/job/159139213678) 未通过：Native STL 文件进入 Web 编译、共享权限类型解析冲突；[旧原生图形消费者](https://github.com/SindreLab/SindreMobile/actions/runs/51494851921/job/159139212898) 读取历史 CLI 和实际 Expo ImageManipulator 类型契约不一致。集中修复保留真实原生编译门槛，并继续使用官方SDK类型。
- 合包本地全量 Node 首次452/453：唯一失败为14模板连续生成的子进程中断；独立复现有 SIGKILL。现在基础生成入口在同一进程共享，业务模板代理复测18/18，合包 CLI 复测10/10；权限独立Web/Expo真实类型及35/35回归通过，图片/图形/相机集成定向10/10通过；整包最终验收仍取后续同一提交的全部结果。
- [Apple Network/Security 合同](https://github.com/SindreLab/SindreMobile/actions/runs/51494852162/job/159139215015) 实际编译 Swift 应用代码成功（111.60s），但发送人收到拒绝时状态为 execution_failed 而非 declined，回环合同未通过；不得标记 iOS 局域网发件已验。
- [可选 Android 原生 STL](https://github.com/SindreLab/SindreMobile/actions/runs/51494851976/job/159139214091) APK 真实构建成功（8m23s）；运行机没有已配置的读写 KVM，未运行模拟器，未更改系统权限。
- Web/微信公开子路径别名实际 Vite 消费复现并修正：统一从 package.exports 选择真实平台源码；根包 TypeScript 自引用解析保留，Node-only 路径不加入 Web/微信。
- Apple 发件修正采用原接收端真实验收过的系统 Network TLS 管道，保留明确身份校验、双方同意后流式读取、不代理重定向及取消，不把本地语法检查称为真 Apple 通过；下一轮原合同重复验收并保留双方向细分日志。

### 第二次集中验收（候选 e061474b）

- [P0 正式运行](https://github.com/SindreLab/SindreMobile/actions/runs/51496976856/job/159146118831) 已通过根严格类型及 Node 全量 **454/454**（合包本地同为454/454、无跳过）。Bun 原始全量因独立 native nearby 测试未解除全局注册导致微信选错宿主。唯一 teardown 修复不变更产品选择逻辑；同版本Bun1.3.14原命令全量复测454/454，Node nearby组61/61，下一次集中仍按原门槛验收。
- [官方原生图形消费者](https://github.com/SindreLab/SindreMobile/actions/runs/51496976827/job/159146118533) 的实际 Expo React19、SVG、GLView 和 ImageManipulator 类型与 Hermes 双端通过。[单独 STL 类型 QA](https://github.com/SindreLab/SindreMobile/actions/runs/51496976933/job/159146120242) 缺本库根 allowImportingTsExtensions 选项，已补至 noEmit 配置，不移除检查。
- [Android 默认构建](https://github.com/SindreLab/SindreMobile/actions/runs/51496976821/job/159146119649)、[可选原生 SVG Android 构建](https://github.com/SindreLab/SindreMobile/actions/runs/51496976827/job/159146731609) 再次成功；[第一轮 iPhone Simulator 真启动](https://github.com/SindreLab/SindreMobile/actions/runs/51494851955/job/159139213403) 实际安装启动并存活8秒；[第一轮实际 iPhone Simulator STL](https://github.com/SindreLab/SindreMobile/actions/runs/51494851976/job/159139213492) 有[原始7个文件截图/测量](https://github.com/SindreLab/SindreMobile/actions/runs/51494851976/artifacts/17732682416)，OpenGL ES3.0、768合成三角面，旋转差83,740像素、复位0、撤后端和二维轮廓成功。不等于实体机实测；[第二轮Android STL](https://github.com/SindreLab/SindreMobile/actions/runs/51496976933/job/159146120132) APK已建，KVM访问条件仍不满足。
- [Apple Network/Security SDK](https://github.com/SindreLab/SindreMobile/actions/runs/51496976795/job/159146119139) 和 [JVM](https://github.com/SindreLab/SindreMobile/actions/runs/51496976795/job/159146119105) 正式真实合同均通过：生产 Swift/Java 与独立 Node 双方向各13,104,273字节、SHA256相同；拒收不读、错误摘要清理。不是实体手机双机、官方第三方 LocalSend 互操作、跨网或永久后台实测。
- [H5 官方模型](https://github.com/SindreLab/SindreMobile/actions/runs/51496976907/job/159146119033) Chrome159 + 官方 MediaPipe真实 SDK1.5.0，不同输入有区别、重复稳定，预热341ms、3次推理177ms。原生模型门槛不由此推断；iOS TaskAudio 固定官方 ABI 要求 UInt，按真实先前日志修正，Android另保留真实完整 JS 成功 marker 和失败诊断。
- Foreground 原生位置 QA 旧门槛假定 Clipboard 不入包；默认 LAN 已明确绑定官方 58.0.4 Clipboard。实核其官方静态导入闭包六个具名文件、6个负例拒绝，仅据实际 source map 验收允许该已配置入口，仍禁止 Taro、未配置的 expo-location 及 expo-sharing；下一集中回归具名输出。
- [第二轮视觉与本地媒体](https://github.com/SindreLab/SindreMobile/actions/runs/51496976795/job/159146118496) 全门槛成功，[修订原图及实际指标](https://github.com/SindreLab/SindreMobile/actions/runs/51496976795/artifacts/17732212022) 已实际复核：390×844 对话居中/保留边缘安全间距，按压矩阵0.978809/下沉1.05957px，按钮48px；另深色320×740、内部手势和 reduced-motion。共享 UI 样例之外的产品审美、实体App视觉仍独立验收。
- 包含六项集中修复的合包本地 Bun1.3.14 原命令全量再次通过454/454、73文件、15.82s，未改变运行器、未移除断言。正式结果取新固定提交。
- [第二轮 P2 Android](https://github.com/SindreLab/SindreMobile/actions/runs/51496976892/job/159146288915) 已真实构建 opt-in APK、启动 Android emulator（03:15:06 UTC），旧验收03:19:17报 No native JS success marker received，未得到真实模型输出或诊断。后续修订保留原成功门槛，明确完整 JS verify 标记及失败进程/崩溃信息；不把启动应用当作端到端推理成功。

### 第三次集中验收（候选 f4ce2c1f）

- [P0 正式日志](https://github.com/SindreLab/SindreMobile/actions/runs/51499584891/job/159154650807) 根严格类型、Node 454/454、Bun 454/454、LocalSend 8/8、H5/微信构建及真实 H5 nearby 消费、两个 werift0.29.4 WebRTC 对端双方向131089/65553字节完整传输均通过；末尾独立 Chromium 聊天 QA 的裸 TS 模块动态加载失败。原固定15文件路由遗漏新增 native-send.ts、graphics/qrcode.ts 及 QR npm 依赖。修复采用已锁定 Vite esbuild 真实构建源闭包、不外部化模块，保持真实双Chromium上下文全部原断言，附加零外部请求/页面错误。云端多context实际起屏遇系统限制，独立本地未能完成双端，仍取下一正式验收。
- [Foreground location/system](https://github.com/SindreLab/SindreMobile/actions/runs/51499584805/job/159154650836) 第三轮正式成功；Android 2,163,676 / iOS 2,154,276 bytes Hermes；真实 source map 具名六个 Clipboard58.0.4 模块，未配置的 Taro、Location、Sharing 均0。
- [STL 原生消费者](https://github.com/SindreLab/SindreMobile/actions/runs/51499584815/job/159154650968) 第三轮官方型验证/Hermes成功。未选配 SVG/GL 时 Android/iOS 2,036,232 / 2,027,384 bytes，选配后3,094,700 / 3,085,380 bytes，明确选择SVG15.16.0、GL58.0.4。原生实体机和专用KVM仍分别验收。
- [第三轮视觉、Apple与JVM真实合同](https://github.com/SindreLab/SindreMobile/actions/runs/51499584895) 三-job全成功，不再次修改已过 TLS。根用户体验/真实设备、实际外部服务仍不以模拟冒充。
- 修复后单context真实 Chromium 实际完成公开 nearby 模块加载、chat 入口/RTCPeerConnection存在、getContactCard 动态 QR 生成148px data:image/gif，浏览器 ESM 432,830 bytes、100源输入、无外部 imports、0外部HTTP/0页异常。双context互传仍取真实正式runner，未把单context模块自检冒充双向实测。
- 同一 Chromium158 对旧 QA 实际复现 404 的两条路由为 /connect/native-send.ts、/graphics/qrcode.ts，报同一动态 import 失败；新QA两个真实独立context均成功导入并进入 paired()；本云机 NETLINK/mDNS 不可用后被 SIGKILL，正向双端断言留真实 runner，不算模拟通过。
- [第三轮 P2 Android 新诊断](https://github.com/SindreLab/SindreMobile/actions/runs/51499584877/job/159154657334) 真实 opt-in APK 构建/模拟器启动，但实际进程启动期崩溃（03:29:57 UTC Main/AndroidRuntime）：androidx.startup.InitializationProvider → WorkManagerInitializer → Room WorkDatabase 实例创建失败，R8 堆栈；未执行模型算法。按实际官方依赖保持规则修正，不能通过关闭全部混淆、跳过初始化或提高超时伪装成功。
- 按 [AndroidX Room 官方修复 e4765e38](https://android.googlesource.com/platform/frameworks/support/+/e4765e38e27a3f4d86188b996df97a52403dff46%5E!/) 已只在明确选装原生AI的生成Android宿主加入官方RoomDatabase无参构造器保留规则，未禁用R8缩减/混淆或WorkManager启动，无依赖更改。实际安装的 Expo58.1.4 官方模板确认 release 配置引用 app/proguard-rules.pro；Node/Bun1.3.14 定向各10/10，保留已有规则、缺少文件/模板不引用规则时明确失败、普通宿主不变。真实新APK启动和推理仍以集中 CI 为准。

### 第四次集中验收（候选 5733b93a）

- [P0 完整正式门槛](https://github.com/SindreLab/SindreMobile/actions/runs/51502282606/job/159163543218) 已整体成功：严格 TypeScript、Node **455/455**、Bun **455/455**（0失败/跳过）、H5/微信构建、LocalSend8/8、两独立 werift真实 WebRTC 双方向131,089/65,553字节、两个独立 Chromium真实数据通道相同核对码/双向文字及98,311/65,537字节逐字节比对、本端取消/对方拒绝/关闭/拒绝配对、H5与微信存储消费者构建及交互。独立裸 TS QA 加载阻断真实消除；不是实体机跨网互通。
- [iOS 实际原生 AI](https://github.com/SindreLab/SindreMobile/actions/runs/51502282607/job/159163544149) 正式 **success**。真实 Xcode 26.6 构建 opt-in binary，04:03:10 UTC 原生日志确认两种合成图像离线推理、重复/错误输入/释放通过；实际 verify() 成功出口位于语音入口、8视觉任务、2帧21点手跟踪、文本分类和512维嵌入、合成音频分类之后。原生 bundle 1,791,817 bytes；非物理iPhone、非真实语音录制。
- [Android 本轮真实原生 AI](https://github.com/SindreLab/SindreMobile/actions/runs/51502282607/job/159163543681) 新规则真实消除 Room/WorkManager 启动期崩溃：app存活、ReactNativeJS 正常进入 speech 与 classification，官方白名单模型长度/SHA256读取通过。03:49:25 UTC 实际 open 解释器失败（AI FAILED: native-interpreter-open）；仍无底层SDK异常详情，故下一轮增加仅针对公开合成数据的有界异常/JNI日志，而不是盲改算法/R8或跳过执行。
- 本头其他 Mac 默认App、STL、TLS 等任务多次未获得runner被取消；前次同一生产模块真实成功的证据保留但不替代本头全部通过。Android STL仍因缺少KVM runner只验证APK。真实实体三端、用户主观审美与实际外部服务门槛均保持未验。

### 第五次集中验收（候选 e07838a4）

- [实际 P0](https://github.com/SindreLab/SindreMobile/actions/runs/51506010888/job/159175769678) 严格 TypeScript 和 Node 455/455 仍通过；Bun 454/455，暴露不同测试顺序下公开 nearby 单例滞留 unknown 平台。确定性复现后，缓存按当前有效平台、原生宿主与当前微信运行时对象更新，切换时明确撤销旧实例扫描；新测试覆盖 unknown→weapp、微信晚注入、切换运行时/取消旧扫描与迟到事件、重新发现新设备、H5和unknown返回。独立 Node 全456/456、微信严格11/11；本机原 Bun 两次全量452/456、453/456，LAN全过，其余为无关CLI模板生成固定5秒资源超时；不算Bun整包通过、不改CI超时。
- [第五轮视觉与本地编解码](https://github.com/SindreLab/SindreMobile/actions/runs/51506010849/job/159175769425) 又一次真实 Chromium159通过，[新原图](https://github.com/SindreLab/SindreMobile/actions/runs/51506010849/artifacts/17735803114)。实测PNG裁剪64×48、JPEG压缩100×50、256×128标注、二维码132×132（原图未变），真实视频导出1秒/非关键帧截取1.25秒、波形64柱、音轨保留/静音移除、音频相关性1；0外部网络/页面错误。Java双向TLS合同再次通过。
- [第五轮 Android 原生 AI](https://github.com/SindreLab/SindreMobile/actions/runs/51506010907/job/159175769945) 新日志再次明确 JNI 官方库加载成功、JS进入任务且模型校验通过；04:16:11 UTC 实际 API open 异常：`Field platform_ for ps2 not found. Known fields are [public static final ps2 ps2.Z, public static volatile qo1 ps2.d0]`。与 [Protocol Buffers Java Lite 官方反射错误](https://github.com/protocolbuffers/protobuf/blob/main/java/lite.md) 对应，按 [官方保留规则](https://github.com/protocolbuffers/protobuf/blob/main/java/lite/proguard.pgcfg) 只给明确选装原生AI的 Android 宿主增加 `-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }`，保留现有Room构造器规则，未禁用R8、未扩大默认宿主依赖、未改iOS/模型算法。真实 Expo58.1.4 release 模板回归、Node/Bun定向各10/10、0跳过。下一轮真实模拟器结果才是模型推理验收。
- [Android STL 第五轮](https://github.com/SindreLab/SindreMobile/actions/runs/51506010882/job/159175769782) 真实 CLI x86_64 APK51,152,985 bytes 构建成功；runner没有已有读写KVM权限，模拟器不可用，未修改权限、不称渲染通过。H5/微信构建不等真实微信AppID，iPhone实际物理设备/Android实际手机、真实第三方服务和用户审美仍需单独验收。

### 第六次集中验收（候选 6cbcd80a）

- [P0 正式完整门槛](https://github.com/SindreLab/SindreMobile/actions/runs/51507990228/job/159182277852) strict TypeScript、Node **456/456**、Bun **456/456**、0失败/跳过、LocalSend8/8、实际 H5/微信消费者编译与浏览器、两独立真实 werift/WebRTC 和 Chromium 对端消息/双向文件、拒绝/取消/断开，整体正式通过。单例跨平台切换回归已在原Bun真实运行顺序中成功，不再受本地资源限时影响。
- [第六轮实际视觉、媒资与 Apple/Java TLS](https://github.com/SindreLab/SindreMobile/actions/runs/51507990294) 3/3 全成功。此前两方向的真实 TLS 与视觉验证未因本批 Android 局部修改退化。Android CLI APK、iOS/Android Hermes、Android SVG 正式构建通过；真实物理设备及 Android STL 既有KVM环境门槛仍分别验证。
- [第六轮 Android P2](https://github.com/SindreLab/SindreMobile/actions/runs/51507990221/job/159183063356) 04:31:17 UTC: 原来的 platform_ 字段丢失错误未再出现，WorkManager启动、Hermes、speech/classification前置和官方 JNI 加载正常；实际 `SindreMediaPipe.open` 报 `java.lang.ExceptionInInitializerError`，SDK 到 JS 的包装只提供外层异常，不能据此猜测进一步规则。下一集中候选只在公开合成输入的Android实验构建临时包裹原生 open 的 Throwable 并保留/重抛原异常，输出完整 cause/initializer exception，保留实际 release R8 的合并配置/映射供故障回溯，并只输出相关公开SDK的实际AAR/JAR consumer声明；不改变产品桥、默认宿主、iOS、模型算法或通用优化。Google MediaPipe [consumer rules 公开问题 #6392](https://github.com/google-ai-edge/mediapipe/issues/6392) 仍未有官方整包规则，不把随意 keep 整包作为正式修复。

### 第七次集中验收（候选 a64bd0d）

- [P0 第七次正式](https://github.com/SindreLab/SindreMobile/actions/runs/51510462237/job/159190366626) strict TypeScript、Node 456/456、Bun 456/456、0失败/跳过，全部原完整 H5/微信、浏览器、网络与传输门槛通过；同头[集中真实视觉及 Apple/Java TLS](https://github.com/SindreLab/SindreMobile/actions/runs/51510462233) 3/3 success。
- [Android 第七次真实 SDK 内层栈](https://github.com/SindreLab/SindreMobile/actions/runs/51510462246/job/159190513710) 04:47:22 UTC；公开合成测试确实写出 `Graph.<clinit>` → `IllegalStateException: no caller found on the stack for: di1`，旧JS外层 `ExceptionInInitializerError` 的真实根因。实际 Gradle AAR/JAR 包含 MediaPipe tasks-core/vision/audio/text **1.5.0**、Protobuf javalite **4.26.1**、Google Flogger/flogger-system-backend **0.6**、Room **2.5.0**、Work **2.9.1**。合并 `configuration.txt` 确认上两轮 Room无参构造和Proto消息字段规则已实际应用；官方 Core/Vision consumer规则覆盖 NativeResultCallback、MaskTracker等，不覆盖此栈帧。
- Flogger 0.6 [官方 FluentLogger 工厂源码](https://raw.githubusercontent.com/google/flogger/flogger-0.6/api/src/main/java/com/google/common/flogger/FluentLogger.java) 需要 `forEnclosingClass()` 的直接栈帧，[官方 StackBasedCallerFinder 源码](https://raw.githubusercontent.com/google/flogger/flogger-0.6/api/src/main/java/com/google/common/flogger/backend/system/StackBasedCallerFinder.java) 固定跳过1个自身栈帧并抛出同样错误，[Google MediaPipe Graph](https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/java/com/google/mediapipe/framework/Graph.java) 静态字段调用该工厂。因此只给明确选装Android AI的宿主保留这两个具体类的两个方法体/栈帧，不扩大到整个 Flogger、MediaPipe或全局R8，不改算法/iOS/默认宿主。真实生成模板Node和Bun定向各10/10；四条必要规则均只出现一次且重复生成幂等，显式断言不禁 shrink/optimize/obfuscate、不增加整个包keep。最终仍以真实模拟器产生完整推理成功标志为准。

### 第八次集中验收（候选 32d41f2）

- [第八真实 P0](https://github.com/SindreLab/SindreMobile/actions/runs/51512508385/job/159197039224) 根 strict TypeScript、Node 456/456、Bun 456/456、原完整 H5/微信及网络/浏览器和传输验证全部通过。
- [第八次真实 Android P2](https://github.com/SindreLab/SindreMobile/actions/runs/51512508372/job/159197214073) 04:59:49 UTC 实际越过旧 Flogger Graph 静态初始化，进入 Google MediaPipe JNI PacketCreator.nativeCreateProto；因 `ProtoUtil$SerializedMessage` 缺少 JNI 按原名查找的 `typeName` 字段发生 `NoSuchFieldError` / SIGABRT。R8实际配置确认 Room、Proto、Flogger 四条原规则均已应用，非模型/GPU或业务算法问题。
- 对应官方固定版本 MediaPipe v1.5.0 [framework/proguard.pgcfg](https://github.com/google-ai-edge/mediapipe/blob/v1.5.0/mediapipe/java/com/google/mediapipe/framework/proguard.pgcfg) 的五个明确 JNI 约束，由官方 Bazel framework 目标使用，实际 Tasks 1.5.0 AAR 合并配置此前缺这五条。一次性补入完整官方五规则：公开 framework 接口回调、Packet 创建/句柄/释放三方法、PacketCreator releaseWithSyncToken 回调、MediaPipeException(int, byte[]) 构造、ProtoUtil.SerializedMessage 精确类。既避免继续遗漏官方 JNI 约束，也不冻结全部 MediaPipe、不关闭全局 R8、不修改默认宿主/iOS或模型算法。只在明确选装 Android AI 的生成工程应用；Node/Bun 各10/10，九条规则均一次，重复配置幂等，真实下一轮 CPU 推理才为门槛。
- 原生 QA 若已取得本次 app PID 且实际 adb device 下二次确认进程消失，或本次清空后 crash buffer 明确包含测试 app，立即保存原 PID/崩溃证据并失败；避免本轮实际已崩仍空等近4分钟。不改变成功标志、正常最多55轮等候。模拟 ADB 控制流三条定向回归（真实已取得PID消失、未取得PID却有本次app crash、原UI成功标志路径）通过；正式模拟器仍需实际验收。
