# 可编辑的能力模板

从仓库根目录执行 `node cli/index.mjs create my-app --template map`，进入生成的目录后执行 `bun install --frozen-lockfile && bun run dev`。换模板时换一个新目录，不覆盖当前工程；这里不假设命令已经发布到 npm。

| 模板 | 点击后实际做什么 | 使用前提 |
| --- | --- | --- |
| `chat` / `transfer` | 当面交换一次性邀请/答复，双方核对后才收发文字；双方单独同意传文件，收到后手动另存 | 需要集成含 `nearby.chat` 的局域网 SDK、同一局域网、前台浏览器或含原生 WebRTC 宿主的 Android/iOS 应用；没有适配器时明确不可用；微信不把分享当作送达 |
| `assistant` | 登录授权的 HTTPS 工作区，手动输入问题后调用服务端本机模型；退出清空回答 | 维护者先安装本地 Ollama 权重、配置离线运行并显式设置 `SINDRE_LOCAL_MODEL`；未配置回报未启用，不返回占位文字 |
| `map` | 按用户选择预览指定路线、尝试唤起高德、搜索指定城市，或单独打开终点；不读取当前位置 | H5/原生交给高德 HTTPS；微信只打开系统地点 |
| `tools` | 在本机换算毫米和英寸；可在本次计算记录与编辑页往返，自选语言或复制结果 | 无账号、无网络 |
| `device` | 用户点击扫描后选中一台 BLE 外设，连接、读标准电量、断开 | 需要前台系统授权和支持对应 GATT 服务的配件；没有连接不等于已配对 |
| `camera` | 复用同一份相机扫码页面 | 只能在支持的宿主、授予权限后扫描 |
| `media` | 手动录自己的声音、播放自己的本地视频 | 浏览器、微信和 Expo 以安装的音视频模块及系统权限为准；不附带第三方音视频 |

SDK 返回 `unsupported` 或 `permission_denied` 等结果时显示原因，不显示“完成”。这些入口不是设备、定位实地或生产验收；不包含付费交易。入口 `examples/field-notes/pages/index/index.tsx` 是业务源码，直接编辑即可。

### 助手与本机联调

在自己可信的电脑上启动支持 `/api/generate` 的本地 Ollama（离线权重，设置 `OLLAMA_NO_CLOUD=1`；不自动下载）。为演示站点准备受信任的证书、私钥和仅供测试的随机工作室口令文件；生成的助手应用中执行 `SINDRE_LOCAL_MODEL=<本机模型名称> node demo/service.mjs dist/h5 cert.pem key.pem code.txt`。服务只监听回环；真机需接入自己维护的 HTTPS 业务服务。页面不会接收、保存或打包模型密钥。参见 [Ollama 请求格式](https://docs.ollama.com/api/generate)。实验室的固定响应仅用于测通信协议，不能当作真实权重推理。

### 相机与端侧 AI 的不同含义

`camera` 默认可扫码、选择照片或录像；这不等于已完成分类、手势或姿态推理。业务要显示真实视觉结果时，单独选择同源模型及可选官方 SDK，使用仓库 `docs/AI_CLASSIFIER.md` 的 `createMediaPipeAI`（单图），或配合端侧任务的 `createWebVision`、`HandTracker` / `qa/ai/tracker-view.tsx`（需含相应模块的版本）。未安装权重或未获权限不生成识别结果。`assistant` 则使用部署者的文本生成服务，不把分类器结果当聊天回复。

### 组装其他并行模块

端侧视觉和邻近连接安装后可选用其公开入口；未安装的模板保持原流程，不宣称已经收件或完成识别。在包含 [AI 任务 #26](https://github.com/SindreLab/SindreMobile/pull/26) 的版本中，宿主先 `ai.configure({platform:'h5',vision:runtime})`；页面按需取 `vision` 或 `HandTracker`，模型与使用指标遵从该模块说明。在包含[局域网模块 #28](https://github.com/SindreLab/SindreMobile/pull/28) 的版本中，`nearby.getSignalCodes(local,role)` 与 `nearby.createSignalScanner(role)` 可替换手动粘贴邀请；这不能替代双方核对。只有已经配对并经用户选定的联系人才能由 `nearby.scanSend` / `nearby.touchSend` 发送，无自动配对或自动接收。

**工作区地图数据**：`map` 模板可选展开已认证服务，明确点按才把输入或示例坐标交给高德。在自己的服务器配置 `SINDRE_AMAP_KEY`（只读服务器环境，不能放入前端配置）。无凭证时返回 503；原来无需密钥的地图预览/唤起仍可独立使用。准备本机合成工作区及 TLS 口令的方法见订单模板文档；地理查询需要部署方有上游配额，本项目不会自动使用商户账户。[数据字段与范围](../../docs/MAP_LOCATION.md)。

已配对会话还可复用通信 SDK 的 [`nearby.sendFiles` 与 `nearby.shareClipboard`](https://github.com/SindreLab/SindreMobile/commit/90775c52)。在用户预览并确认后再发送；模板不自动读取剪贴板，也不把系统分享当成对端收到。此能力随通信批次集成，并非本模板的双手机验收结果。
