# 高频场景 API 规划

目标：面向人的任务，一行调用完成常见操作，自动处理必要权限、初始化、清理、平台适配、取消和错误反馈。以下均为拟议 API，尚未实现。

| 场景 | API |
|---|---|
| 二维码/条码 | camera.scanQRCode(), camera.scanBarcode() |
| 拍照/录像 | camera.takePhoto(), camera.recordVideo() |
| 相册 | image.pick() |
| Wi-Fi | wifi.getConnected(), wifi.isConnected(ssid), wifi.connect(ssid, password), wifi.openSettings() |
| 蓝牙 | bluetooth.scan(), bluetooth.pair(deviceId), bluetooth.connect(deviceId), bluetooth.disconnect(deviceId), bluetooth.read(options), bluetooth.write(options), bluetooth.subscribe(options) |
| 定位 | location.get() |
| 生物认证 | biometric.verify() |
| NFC | nfc.read() |
| 音频 | audio.record(), audio.play(url) |
| 系统 | phone.call(number), share.file(path), clipboard.copy(text) |

## 完整任务封装
二维码扫描默认打开精致扫描页面，支持取消、权限提示、识别后返回并释放资源；按需支持相册识别、闪光灯、连续扫描。Wi-Fi 检查区分已连接、未连接、无法读取及权限不足，不得将未知当作未连接。连接时遵守平台授权及系统确认；无法主动开启 Wi-Fi 时提供设置引导（仅平台允许时）。蓝牙提供设备选择、搜索、连接、服务发现、读写和通知订阅；BLE 连接不等同于系统配对，pair 仅在平台支持时执行，不能伪造成功。支持可选过滤、超时、取消和资源释放。默认 UI 使用统一主题和警告组件，不要求业务自行拼接流程。

## 三端限制
Android、iOS、微信小程序分别验证。iOS 和小程序可能限制 SSID 读取、Wi-Fi 开关/连接、系统蓝牙配对及设置跳转。平台缺失可选能力仍须编译；运行时返回明确不可用状态并统一警告，不能绕过系统权限。密码及设备敏感信息不得进入日志。

## 验收
P0 优先验证扫码、Wi-Fi 检测、BLE 搜索连接及权限拒绝/不支持路径；P1 提供单行调用、默认精致交互、三端兼容矩阵和真实设备测试。其他高级功能按需求推进。
