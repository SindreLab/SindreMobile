# 现场工作区：看板、表单与预约意向

三个可编辑入口共享同一套普通草稿、服务端版本检查和移动页面，不增加新的运行依赖。示例仅记录合成样件的状态和时段偏好，不允许填入身份/病例，不下单、不占用预约时段、不付款。线下可以继续编辑已登录账户的本机草稿；没有账户或会话时，不能离线登录。

```sh
node templates/shop/create.mjs MyField dashboard # 或 form、booking
cd MyField
bun install --frozen-lockfile
bun run build h5
```

在生成工程下运行受控本机服务，浏览器打开终端给出的 HTTPS 地址：

```sh
demo=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -keyout "$demo/key.pem" -out "$demo/cert.pem"
(umask 077; openssl rand -hex 18 > "$demo/code")
node demo/service.mjs dist/h5 "$demo/cert.pem" "$demo/key.pem" "$demo/code"
```

只为本机联调信任该临时证书；不要公开托管示例服务。工作区访问码在你指定的文件中。微信/原生需正常的已部署 HTTPS 业务域名，改生成页的 `endpoint.ts`，微信还需配合法域名。H5/微信/原生共用业务源；平台构建、模拟器和真机验收是不同证据。

1. 登录后打开「现场记录」或「预约意向」，选择一个值，**只写本机**。返回看板会展示草稿；切换用户不会复用另一会话的工作区键。
2. 点击「确认同步草稿」才发出条件写入。相同设备断网时，草稿保留，不后台重试。服务端按认证账户和文档独立校验版本。
3. 两台客户端编辑同一文档时，第二份不会覆盖第一份。界面显示服务器版本，可以保留草稿，或明确舍弃后载入服务端当前值再编辑。如果写入成功但回执丢失，也按此流程核对，没有重复的副作用。
4. 退出后页面清空。只有重新登录同一工作区才能在示例内读取缓存。同一浏览器会话仅打开一个写入页；本机草稿采用普通设备存储，不防止能读取设备磁盘的人访问。应用锁不代替本机加密和后端鉴权。

## 服务契约

- 登录沿用订单示例的短时会话，无凭据持久化。认证后 `GET /api/field` 返回该账户不可作为凭据使用的独立工作区标识。
- `GET /api/field/{inspection|booking}` 返回 `{revision,value}`（空记录版本 0）。情况/时段是可编辑模板里的业务规则，不进入核心。
- `PUT /api/field/{kind}` 必须带 `{revision,value}`。示例服务原子地检查账户和版本，返回新版本；冲突返回 HTTP 409，客户端读取对方版本，不重发。对生产接入，持久化独立工作区标识并将条件更新放在单条 SQL 或事务中。
- 该服务仅为回环 HTTPS 合成样例，重启会清空服务记录并生成工作区新标识。**不得以本机普通缓存容纳个人资料、订单明细或密钥**；需要加密/跨设备真实账户请接入自己的配套后端和原生安全存储。

业务在 `examples/field-notes/pages/index/` 可直接改；`createDraft` 也可以独立使用，并为宿主注入可串行化的本机存储和远端协同接口。
