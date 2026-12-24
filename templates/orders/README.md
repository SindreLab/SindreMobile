# 样件交付台

这是可复制修改的应用模板，不是 SDK 的订单模块。使用一个受保护的业务服务完成：**登录 → 查看会员权益和本人的订单 → 显式选择和上传 STL → 重新读取并预览服务端附件 → 退出**。代码、会员及订单归属均由服务端确认。没有下单、支付、第三方账号或真实客户数据。

## 运行
在 SindreMobile 仓库运行 `node templates/shop/create.mjs MyDesk orders`。进入 MyDesk 后，运行 `bun install --frozen-lockfile` 和 `bun run build h5`。用本地测试服务打开生成应用：

```bash
# 在 MyDesk 中执行；测试密钥放在临时目录，勿提交。
demo=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -keyout "$demo/key.pem" -out "$demo/cert.pem"
(umask 077; openssl rand -hex 18 > "$demo/code")
node demo/service.mjs dist/h5 "$demo/cert.pem" "$demo/key.pem" "$demo/code"
```

浏览器打开终端给出的本机地址（仅在受控本机信任该测试证书）。使用测试访问码文件中的内容登录，选择订单，再选择 **1 MiB 以内**的合成 STL，点击「确认上传」。查看器读取服务端副本，不回显本地选择。另存源文件不受影响。退出后服务端令牌失效；刷新页面需要重新登录。若有待提交的文件，切换订单会取消选择。

## 替换为自己的后端
应用代码在 `examples/field-notes/pages/index/`，改单个 `adapter.ts` 即可换业务契约。H5 默认只访问当前 HTTPS 源；微信或其他域名需要在 `endpoint.ts` 设置自己部署的 HTTPS 源（不含路径、凭证），并配置平台合法域名。不要把登录码、token 或密钥编译进客户端。

| 接口（根 /api） | 示例契约 |
|---|---|
| POST /session | 提交用户输入的访问码，返回短时 token；只存当前页面内存 |
| GET /membership | 当前用户的等级、有效状态/到期日、订单与交付权限；页面只展示，不授予权益 |
| GET /orders | 使用 Bearer 取当前 profile（member、canUpload）及 orders（id、title、status、model） |
| POST /orders/:id/ticket | 服务端核对订单归属、会话、当前上传权益（实际上传时再次核对），签发绑定会话及订单的短时一次性票据 |
| POST /orders/:id/attachment | multipart 两个字段：file 和 ticket；不在 URL 中放凭证，不自动重试写入 |
| GET /orders/:id/model | 经授权，返回 bytes 和 base64；预览前校验预算，交给现有 ThreeViewer 解析 |
| DELETE /session | 后端撤销会话及待用上传票据，客户端清空个人数据 |

`demo/service.mjs` 只绑定回环：启动时提供随机码、内存数据、两笔合成样件订单。它不是生产身份系统或支付系统。真实业务应替换认证、文件存储、审计、会话与业务授权；不可对外部署该演示服务。示例不导入生产数据也不联系外部提供商。

**宿主边界**：H5 HTTPS + WebGL2 走完整流程；各宿主都由业务用户显式请求附件，直接调用 SDK 的 ThreeViewer；模板不硬编码系统名称来屏蔽能力。微信采用 SDK 选取/上传接口，但不宣称微信三维预览已真机验收；没有 AppID/真机凭据不算真机通过。原生写请求、文件选择及三维适配取决于所用 SDK 与宿主，当前模板不宣称原生真机验收。未配置可信服务不会发送任何凭证。

**合成账号不是权限组。** 多个访问码同属协作等级时，仅看到相同格式的样件目录；每个账号保存自己的附件、草稿和现场记录，同账号再登录才回到原工作区。服务进程重启后样件状态会消失。

**切换账号和慢请求。** 本机先清旧账户，再等服务端撤销；旧登录迟到签发的凭据只尝试撤销自身，不能替换新用户。资料、订单、模型、地图、助手与账户面板只接收本会话发起的请求结果；旧进度或回执不会写入新账号视图。后台仍须按每个请求校验归属和过期。
