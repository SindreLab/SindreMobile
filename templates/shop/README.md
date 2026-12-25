# 山野制纸 · 可编辑的选物 / 会员模板

演示如何用同一份业务源码组合选物、草稿清单、会员预览。产品与档案全是本地合成样例；无需账号、网络、密钥或支付渠道。**不会创建真实订单、收款、发放会员或变更订阅。**

## 从仓库开始

```sh
node templates/shop/create.mjs MyShop
# 或以只读会员中心为首页，同一套代码：node templates/shop/create.mjs MyClub member
cd MyShop
bun install --frozen-lockfile
bun run dev         # 浏览器 H5
bun run build weapp # dist/weapp；H5 用 bun run build h5
```

Node 22.18+、Bun 1.3.14。生成器只创建新目录，不覆盖已有项目；使用仓库的正式源码 CLI 和锁文件，不需要安装 npm 上的同名包。不改默认「项目手记」或 SDK 根导出。源码尚未发布。原生工具链、产物和能力限制见生成工程的 `docs/NATIVE_CLI.md`；开发构建不是商店发布。

## 走一遍

1. **选物**：打开纸品，调数量，加进清单。用「搜索 / 筛选」交叉按名称、规格、类别查找，清除后返回全部。
2. **清单**：增减数量或移除，查看整数分计算的小计、合计。点「保存本机草稿」才写入，刷新后可恢复；移空并保存后也能恢复空清单。读取失败或旧格式损坏时只提供临时编辑，**不覆盖旧数据**。保存失败保留当前清单可重试。默认未安装原生存储适配器时同样不宣称已保存。
3. **会员**：切换两份只读合成档案，查看权益说明。切换只是页面预览；不会改变价格、授予真实权限或保存任何身份。

## 接入自己的服务

生成后改 `examples/field-notes/pages/index/`。目录名由基础宿主使用，是生成工程里的共享业务页，不需要维护三套业务。
- `model.ts`：替换商品编号、展示内容、单位分金额和只读档案。样例 3 个 SKU、单项最多 9 件是模板业务，不是 SDK 限制。
- `index.tsx`：页面状态、加载/保存、会员展示；`parts.tsx` / `parts.native.tsx` 仅渲染表面，不放购物或权益规则。共享 `Screen/Group/Entry/Action` 和 `storage` 从 SDK 按需导入。模板不新增运行依赖。
- 推荐后端边界：目录返回服务端展示价；草稿或询价提交 **SKU + 数量 + 幂等键**，服务端重算金额与库存；权益视图从已认证、未过期的服务端快照读取。生产授权、支付订单与回调、退款及订阅均由业务服务处理。客户端价格、切换的档案或本地草稿绝不作为支付或权益凭据。
- 本实现没有真实收银台、物流、登录、续费、恢复购买或平台支付适配，不把它们写成已完成。不要往普通草稿存储写令牌、账号或患者信息。

## 验收与边界

仓库 `node --test tests/shop-template.test.mjs`；生成工程内 `node --test tests/core.test.mjs`。在仓库运行 `node templates/shop/qa.mjs <已构建工程> <截图输出目录>` 可跑 H5 浏览器回归（QA 使用仓库既有 Playwright，不进入用户依赖）。原生安全存储、真实权限、真机、真实商城后端没有由模板测试覆盖。

设计参考：[Apple HIG · Collections](https://developer.apple.com/design/human-interface-guidelines/collections) 的可辨识行布局与触达空间；[UI Notes 购物目录](https://uinotes.com/app?catalogue=13) 作为移动目录入口而非复制素材。暖纸底、松墨操作色、三张原创本地纸品图；没有广告轮播、倒计时或虚构促销评分。设备系统深浅色自动适配；实际兼容性以 PR 的测试记录为准。

### 连接自己的账户中心（可选）

在会员页选择「连接账户中心」，只在手动登录后读取账户数据；退出将立即清空页面。未配置账户服务时原商品预览和草稿照常可用。部署自己的 HTTPS 服务，或按 orders 模板的步骤使用随工程生成的 `demo/service.mjs` 合成工作区；生产用途请使用自己的认证、账单、计量和会话服务。示例不收费；受控活动产生的联调积分不能兑换现金。服务地址可在生成工程 `examples/field-notes/pages/index/workspace/endpoint.ts` 中显式指定。参见 [SDK 调用](https://github.com/SindreLab/SindreMobile/blob/feat/order-desk-template-20261223/docs/MEMBERSHIP.md)。

### 试用会员活动（自愿开启）

配置合成工作区时，在**本机服务端**设置环境变量 `SINDRE_DEMO_BENEFITS=1` 再按原命令启动 `demo/service.mjs`。打开会员页 → 连接账户中心 → 登录 → **查看会员活动**。你可以取消或确认签到、领券、登记另一合成账号的邀请码；进入其他会话再返回可从列表明确选择退出哪个设备。服务端限制每个合成账户最多 3 个活跃会话。每笔动作在本次确认前都不会写入；回执不明可点击核对，不自动重试。未开启时，其他账户功能和离线模板仍可用。原生外部商店、真实账号和真钱交易不属于这个本机示例。
