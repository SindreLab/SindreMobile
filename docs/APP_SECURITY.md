# 应用管理与安全

目标：一行调用、系统授权引导、国内可用、按需依赖、多端编译与统一能力警告。

## 应用管理候选 API
app.open(id), app.find(name), app.isInstalled(id), app.getInstalled(), app.getInfo(id), app.openSettings(id), app.openStore(id), app.openURL(url), app.share(data), app.install(file), app.uninstall(id), app.checkUpdate()。支持系统 Intent、Deep Link、Universal Link、应用间分享与返回结果（平台允许时）。Android 应用可见性受系统及商店政策限制，默认仅查询明确目标，不申请全量查询权限；iOS 不提供通用已安装应用列表或任意安装卸载，小程序仅允许平台规定的跳转。安装卸载必须由系统授权确认，不绕过限制。未知与未安装区分，不伪造成功。

**已接入的独立操作：** [`biometric.verify()`](HARDWARE_ACTIONS.md) 为原生 Android / iOS 提供可选的本机身份校验；这不等于下文的应用锁、登录、支付或防截屏能力已完成。

## 应用安全候选 API
security.lock(), security.authenticate(), security.preventScreenshot(), security.hidePreview(), security.checkIntegrity(), security.checkDevice(); crypto.encrypt/decrypt/encryptFile/decryptFile; secureStorage.set/get/remove。支持应用自身密码锁、系统生物识别、后台超时锁定、隐私遮挡、安全密钥管理、数据与文件加密、签名与完整性验证。AppLock、BiometricGate、SecureFilePicker 为候选产品级组件。生物识别采用系统接口，不自行采集指纹或面部模板。

采用成熟加密实现（如 AES-GCM），随机 nonce、认证标签、密钥版本及安全随机数；密钥由 Android Keystore / iOS Keychain 等平台安全机制管理，不硬编码密钥；跨设备解密需显式密钥交换或密码派生方案。小程序安全存储能力不足时明确提示，不静默降级为明文。应用发布签名、混淆与资源保护由构建工具按需提供，不承诺源码不可逆向。Root/越狱检测仅风险信号，不作绝对安全保证。Android 防截屏按窗口能力实现；iOS 普通应用不能保证阻止截图，支持可行的录屏检测及后台遮挡；小程序按平台能力。应用锁仅保护自身，不承诺锁定或加密其他应用。

## 结构与验收
复用 src/app、src/system、src/storage；安全公共入口按需建立 src/security，避免重复实现。P1 应用跳转、分享、安全存储、生物识别与自身应用锁；P2 文件加密、完整性、隐私保护、应用查询与受限安装流程。验证无 GMS Android、iOS、小程序构建、授权拒绝、未知应用状态、密钥丢失、篡改数据、后台恢复及不支持能力。以上为设计目标，尚未实现。
