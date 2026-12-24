# 浏览器开发记录（非综合验收）

同一份 dashboard 模板和本机 HTTPS 合成服务。Chromium 158.0.8127.0：两份隔离的浏览器存储，同一合成账户。A 断网保存，刷新后重新登录恢复；B 更新；A 收到 409 后保留原草稿，并明确选择采用服务端；B 同步预约意向。业务写请求实测 200、409、200，测试未对外联网。记录：[JSON](result.json)。

- [390px 浅色：断网草稿](01-offline-form-light-390.png)
- [390px 浅色：处理另一设备的变更](02-conflict-light-390.png)
- [360px 深色：工作看板](03-dashboard-dark-360.png)

同一份源码通过 TypeScript 和 H5/微信生成；未进行 Android、iPhone 或微信 AppID 真机验收。不涉及生产订单、预约或支付。
