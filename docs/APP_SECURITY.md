# 应用管理与安全

目标：一行调用、系统授权引导、国内可用、按需依赖、多端编译与统一能力警告。

## 应用管理候选 API
app.open(id), app.find(name), app.isInstalled(id), app.getInstalled(), app.getInfo(id), app.openSettings(id), app.openStore(id), app.openURL(url), app.share(data), app.install(file), app.uninstall(id), app.checkUpdate()。支持系统 Intent、Deep Link、Universal Link、应用间分享与返回结果（平台允许时）。Android 应用可见性受系统及商店政策限制，默认仅查询明确目标，不申请全量查询权限；iOS 不提供通用已安装应用列表或任意安装卸载，小程序仅允许平台规定的跳转。安装卸载必须由系统授权确认，不绕过限制。未知与未安装区分，不伪造成功。

## 应用安全候选 API
security.lock(), security.authenticate(), security.preventScreenshot(), security.hidePreview(), security.checkIntegrity(), security.checkDevice(); crypto.encrypt/decrypt/encryptFile/decryptFile; secureStorage.set/get/remove。支持应用自身密码锁、系统生物识别、后台超时锁定、隐私遮挡、安全密钥管理、数据与文件加密、签名与完整性验证。AppLock、BiometricGate、SecureFilePicker 为候选产品级组件。生物识别采用系统接口，不自行采集指纹或面部模板。

采用成熟加密实现（如 AES-GCM），随机 nonce、认证标签、密钥版本及安全随机数；密钥由 Android Keystore / iOS Keychain 等平台安全机制管理，不硬编码密钥；跨设备解密需显式密钥交换或密码派生方案。小程序安全存储能力不足时明确提示，不静默降级为明文。应用发布签名、混淆与资源保护由构建工具按需提供，不承诺源码不可逆向。Root/越狱检测仅风险信号，不作绝对安全保证。Android 防截屏按窗口能力实现；iOS 普通应用不能保证阻止截图，支持可行的录屏检测及后台遮挡；小程序按平台能力。应用锁仅保护自身，不承诺锁定或加密其他应用。

## 结构与验收
复用 src/app、src/system、src/storage；安全公共入口按需建立 src/security，避免重复实现。P1 应用跳转、分享、安全存储、生物识别与自身应用锁；P2 文件加密、完整性、隐私保护、应用查询与受限安装流程。验证无 GMS Android、iOS、小程序构建、授权拒绝、未知应用状态、密钥丢失、篡改数据、后台恢复及不支持能力。以上为设计目标，尚未实现。

## 已提供：保护自己的应用视图

```ts
import { createAppLock } from 'sindremobile/app/lock'
const gate = createAppLock(verifyCurrentUser, { afterMs: 30_000 })
const off = gate.subscribe(state => showPrivateView(state === 'unlocked'))
// 验证器返回 Promise<Result<boolean>>。在按钮事件内 await gate.unlock()，退出时 gate.lock()。
// 页面卸载时 off(); gate.dispose()。
```

新实例总是锁定。离开前台先遮挡视图，到时必须重新验证；验证失败、应用状态不可观察、验证期间进入后台或退出时不予解锁。可绑定宿主的系统身份提示或自己的服务端登录，**不提供、保存或代替口令校验**。页面只在 `unlocked` 渲染受保护内容；这不是 OS 防截屏、设备加密或服务端授权，也不锁其他应用。默认复用 lifecycle：Android/iOS AppState、H5 visibility、微信应用级前后台事件；未见前台事件时保持关闭。需在实际宿主验证身份提示与系统切换，不把接口合同测试当成真机证明。
