# 应用管理与安全

目标：一行调用、系统授权引导、国内可用、按需依赖、多端编译与统一能力警告。

## 应用管理
公共入口 `apps` 支持 `open/find/isInstalled/getInstalled/getInfo/openSettings/openStore/openURL/share/install/uninstall/getVersion/checkUpdate`。见[接入示例、平台能力与限制](SYSTEM_SERVICES.md#应用管理)。支持系统 Intent、Deep Link、Universal Link、应用间分享与返回结果（平台允许时）。Android 应用可见性受系统及商店政策限制，默认仅查询明确目标，不申请全量查询权限；iOS 不提供通用已安装应用列表或任意安装卸载，小程序仅允许平台规定的跳转。安装卸载必须由系统授权确认，不绕过限制。未知与未安装区分，不伪造成功。

**已接入的独立操作：** [`biometric.verify()`](HARDWARE_ACTIONS.md) 为原生 Android / iOS 提供可选的本机身份校验；这不等于下文的应用锁、登录、支付或防截屏能力已完成。

## 应用安全候选 API
security.lock(), security.authenticate(), security.preventScreenshot(), security.hidePreview(), security.checkIntegrity(), security.checkDevice(); crypto.encrypt/decrypt/encryptFile/decryptFile; secureStorage.set/get/remove。支持应用自身密码锁、系统生物识别、后台超时锁定、隐私遮挡、安全密钥管理、数据与文件加密、签名与完整性验证。AppLock、BiometricGate、SecureFilePicker 为候选产品级组件。生物识别采用系统接口，不自行采集指纹或面部模板。

采用成熟加密实现（如 AES-GCM），随机 nonce、认证标签、密钥版本及安全随机数；密钥由 Android Keystore / iOS Keychain 等平台安全机制管理，不硬编码密钥；跨设备解密需显式密钥交换或密码派生方案。小程序安全存储能力不足时明确提示，不静默降级为明文。应用发布签名、混淆与资源保护由构建工具按需提供，不承诺源码不可逆向。Root/越狱检测仅风险信号，不作绝对安全保证。Android 防截屏按窗口能力实现；iOS 普通应用不能保证阻止截图，支持可行的录屏检测及后台遮挡；小程序按平台能力。应用锁仅保护自身，不承诺锁定或加密其他应用。

## 结构与验收
复用 src/app、src/system、src/storage；安全公共入口按需建立 src/security，避免重复实现。P1 应用跳转、分享、安全存储、生物识别与自身应用锁；P2 文件加密、完整性、隐私保护、应用查询与受限安装流程。验证无 GMS Android、iOS、小程序构建、授权拒绝、未知应用状态、密钥丢失、篡改数据、后台恢复及不支持能力。以上为设计和集中验收目标；下面按能力列出已交付范围，未列为已验的不作通过处理。

## 已提供：保护自己的应用视图

```ts
import { createAppLock } from 'sindremobile/app/lock'
const gate = createAppLock(verifyCurrentUser, { afterMs: 30_000 })
const off = gate.subscribe(state => showPrivateView(state === 'unlocked'))
// 验证器返回 Promise<Result<boolean>>。在按钮事件内 await gate.unlock()，退出时 gate.lock()。
// 页面卸载时 off(); gate.dispose()。
```

新实例总是锁定。离开前台先遮挡视图，到时必须重新验证；验证失败、应用状态不可观察、验证期间进入后台或退出时不予解锁。可绑定宿主的系统身份提示或自己的服务端登录，**不提供、保存或代替口令校验**。页面只在 `unlocked` 渲染受保护内容；这不是 OS 防截屏、设备加密或服务端授权，也不锁其他应用。默认复用 lifecycle：Android/iOS AppState、H5 visibility、微信应用级前后台事件；未见前台事件时保持关闭。需在实际宿主验证身份提示与系统切换，不把接口合同测试当成真机证明。

## 已提供：自有小文件保护

`sindremobile/security` 提供 `webFileVault(openExistingKey)`。只处理当前应用自己保存的 `sindremobile-owned-file/1` 数据。宿主按当前账号和 keyId 提供有权使用的 AES-256-GCM 密钥；Web Crypto 使用不可导出密钥，每份数据生成独立随机 nonce，密钥版本标识参与认证。不会导出密钥、读第三方受保护文档或覆盖原文件。8 MiB 为单次内存预算；建议大文件交给经过验证的原生流式存储模块。

```ts
import { createSessionVault } from 'sindremobile/security'
const vault = await createSessionVault()
if (vault.ok) {
  const sealed = await vault.value.encryptFile(new TextEncoder().encode('仅本会话的备注'), 'session')
  if (sealed.ok) {
    const opened = await vault.value.decryptFile(sealed.value)
    if (opened.ok) display(opened.value)
  }
}
```

会话示例重启后不能恢复；真实长期文件需提供可靠密钥托管，取不到本人密钥就返回失败，不临时造钥、不降级保存明文。需要持久原生设备密钥时使用下节的 `openDeviceFileVault`，不要把普通 SecureStore 字符串读回 JS 充当不可导出的密钥。不支持 Web Crypto 的小程序不偷偷安装 JS 加密。应用整体二进制的签名/真机证明不属于这个文件函数。标准参考：[W3C Web Crypto](https://www.w3.org/TR/WebCryptoAPI/)。

## 已提供：应用窗口保护

```ts
import { createScreenPrivacy } from 'sindremobile/security'
import * as ScreenCapture from 'expo-screen-capture' // 由原生应用按需安装
const privacy = createScreenPrivacy('android', ScreenCapture) // 每个应用复用一个实例
const active = await privacy.hidePreview()
// 关闭受保护界面时 await active.value.release()（先判断 active.ok）
```

Android 委托系统窗口保护，iOS 只请求最近任务的专用遮挡；iOS `preventScreenshot()` 不声称能封锁用户全部截图。H5/小程序在没有受支持系统能力时直接提示。组件同时保护窗口时，最后退出的界面才解除；未确认解除可重试。库不采集截图、不监听相册、不绕开权限。这些是宿主接口实现，不是真机截图防护认证。来源：[Expo ScreenCapture](https://docs.expo.dev/versions/latest/sdk/screen-capture/)。


**在 H5 跨重开保存自己的密钥**：显式 `openLocalFileVault(本账户不透明作用域)`，再 `await handle.provision('v1')`，调用同一 handle 的 `encryptFile / decryptFile`。同源 IndexedDB 保存不可导出 CryptoKey，不把密钥序列化进 localStorage；无权限、隐身存储/数据清理、其他浏览器/账号、密钥丢失均不会回退成明文。调用 `forget('v1', confirmIrreversible)` 将令已有加密文件可能永久无法打开；默认不会删除或覆盖密钥。宿主退出时 `close()`。这不是硬件保险箱：同源脚本仍可能在用户会话内请求用钥，不提供跨设备密钥恢复。

[真实 Chromium 记录](../templates/capabilities/evidence/browser-security.json)：同源重载后仍可用原密钥读回合成文件，另账户不可读，取消删除保持原件可读，明确删除后不再能读。React 渲染错误可通过页面重试恢复，诊断结果不含原异常文本；不等于 Android/iOS 窗口防截图实测。

## 安装包资源与应用实例：不要混淆两种检查

- `const r=await checkIntegrity(appAssetBytes, expectedSha256)`：从 `sindremobile/security` 导入，使用系统 Web Crypto SHA-256，比对自己应用资源与**已经通过可信渠道获得**的清单；成功读取结果仍需判断 `r.value.matches`。可选注入 Expo Crypto 官方 `digest` 以适配原生。只校验指定字节，不证明 APK 签名、开发者身份或整部手机无风险。
- 原生业务需官方应用实例证明时才配置 `createDeviceCheck({platform,native,server,...})`；其中 `native` 可为 SDK 58 的 [Expo AppIntegrity](https://docs.expo.dev/versions/v58.0.0/sdk/app-integrity/)。在用户主动操作时 `await device.checkDevice('model.download',()=>requestConsent())`，调用前会说明并确认。Android 需开发者自己的 Cloud Project、已开通 Play Integrity 及合规流程；iOS 需已由本人后台验证注册的 App Attest key ID，模拟器不能冒充真实实例。先取与账号/请求绑定的一次性 challenge，拿到官方证明后送回该应用自己的后端独立核验；客户端不记录 challenge、证明、密钥或指纹，查询结果仅包含范围、服务端核验时间及其策略结论。Android 无 GMS、iOS 未注册或其他平台不得降级为“可信”。
- 证据边界：资源摘要在本机标准库上跑过，Android/iOS **协议调用及回执取自明确标注的合成宿主**。没有在真实 Google/Apple 账户上发起证明，也不提供通用越狱/Root 探测。具体后台挑战绑定、重放防护、Google 服务端验票、Apple 一次注册和断言核对由应用自己的服务实施；SDK 不销售或签发证明。iOS App Attest 针对应用实例，不是对整台设备安全的背书。

## 设备绑定的小文件托管（原生宿主）

```ts
import { openDeviceFileVault } from 'sindremobile/security/device'
const result = await openDeviceFileVault(account.opaqueId)
if (result.ok) {
  const vault = result.value
  const key = await vault.provision('v1') // 幂等；只有这步会创建密钥
  if (key.ok) {
    const output = await vault.encryptFile(myBytes, 'v1')
    if (output.ok) saveAppFile(output.value) // 自己决定是否写盘，不覆盖原件
  }
  vault.close() // 释放本账户句柄，不删除密钥
}
```

使用新生成的 Expo 宿主即可调用；已有原生项目把 `templates/expo/modules/sindre-device-vault` 作为 Expo 本地模块加入并重建。没有 Expo 的宿主可在平台无关入口显式提供等价驱动。密钥按**应用＋不透明账户作用域＋版本**隔开，文件只在原设备、对应账户密钥存在时可解。作用域是命名空间，不代替用户登录。单次上限 8 MiB；只处理自己的 `sindremobile-device-file/1`，不接受浏览器保险箱或第三方格式。过期、被删除的密钥不会自动重建；显式 `forget('v1',confirm)` 可能导致文件永久不可读。不要在不同进程或扩展里并发管理同一密钥，也不应在日志里写数据。

| 平台 | 系统路径 | 限制 |
|---|---|---|
| Android | [AndroidKeyStore](https://developer.android.com/privacy-and-security/keystore) 内生成 AES-256；系统 Cipher AES-GCM、随机 IV，密钥不离开该服务 | 不承诺所有设备有 StrongBox；卸载、清除存储或失去原密钥不恢复。 |
| iOS | [Secure Enclave 私钥](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave)＋[Security.framework ECIES](https://developer.apple.com/documentation/security/using-keys-for-encryption)，Keychain 仅本机解锁可用，私钥不导出 | 不支持 Secure Enclave/算法或设备锁定即不可用，不静默生成软件密钥。 |
| 微信/H5 | 不冒充系统密钥库 | H5 如只需要浏览器本地保护可显式选择 `openLocalFileVault`。 |

源码和合成宿主测试不证明实体设备托管、锁屏及卸载行为；须在合包验收时独立记录。
