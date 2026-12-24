# 地图、定位与导航
中国大陆优先、极简 API、少依赖、统一平台能力。优先高德地图作为可选地图服务商；基础定位优先系统或小程序定位接口，不强制依赖地图 SDK。区分获取定位、地图展示、外部应用启动与导航。
候选 API：location.get/watch/getAddress/openSettings/addGeofence；map.search/searchNearby/open/navigate/getRoute/getDistance/pickLocation/geocode/reverseGeocode。map.open({provider:"amap"}) 启动高德地图；map.navigate("深圳北站") 默认按配置选择可用地图，支持显式 provider、目的地坐标、驾车/步行/骑行等模式。未安装时提供用户可选的网页或其他地图，不静默跳转。小程序使用平台允许的定位与地图接口，外部应用启动受限时统一提示。
候选组件：MapView、LocationPicker、NavigationButton、NearbyPlaces。默认权限引导、定位状态、精度、加载和失败反馈；后台定位和围栏需独立授权、明确用途及停止机制。
坐标必须标记 WGS84/GCJ02/BD09，国内地图坐标转换明确且符合服务商规则，避免重复转换；距离计算区分直线与路线。高德、腾讯、百度等通过 provider 适配按需引入，优先高德，避免同时打包多个 SDK。密钥按服务商规则限制应用/域名，服务端密钥不得打包。定位数据最小化，不默认上传或持续跟踪；地理编码等联网服务明确说明。
复用 hardware/location，地图服务按需置于 src/map，避免重复实现。P1 系统定位、权限、外部地图跳转；P2 高德地图组件、搜索、路线、地理编码及围栏。验证中国大陆网络、无 GMS Android、iOS、小程序、权限拒绝、未安装高德、坐标一致性、离线和三端编译。[location.get() 前台单次定位](LOCATION_SYSTEM.md) 已有系统接口；下文列出实际已接入的外部地图功能；文末另列已接入的数据服务和仅前台的业务围栏，不等于后台系统监控。

## 本版本可调用的接口

`import { map } from "sindremobile/map"`；用户点按时 `await map.open({name, latitude, longitude, crs:"GCJ02"})` 或 `await map.route(from, to, "walk")`。浏览器／原生通过高德官方 HTTPS 查看地图；微信只走 `wx.openLocation`，不能用地点预览伪装路线成功。标记区分 GCJ02/WGS84；路线两端必须是已知 GCJ02，库不猜坐标系。调用成功表示移交，不是导航、到达或物理定位成功。

参考：[高德标点](https://lbs.amap.com/api/uri-api/guide/mobile-web/point)、[高德路线](https://lbs.amap.com/api/uri-api/guide/travel/route)、[微信打开位置](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.openLocation.html)。`map.search(keyword,{city,center?})` 由用户触发去[高德搜索页](https://lbs.amap.com/api/uri-api/guide/search/search)，不伪装成已拿到 POI 列表。`map.navigate(from,to,mode)` 明确请求唤起地图；是否安装、是否开始行程不能由应用判定。`map.pickLocation()` 只在支持的微信宿主打开系统选点，`map.getDistance(from,to)` 是同坐标系球面近似距离（米），不是路线里程。尚无真实手机导航、获授权的高德 Web 服务账户或后台系统围栏验收。

## 在界面内读取地理数据，而不是仅打开地图

业务按钮在用户明确同意后通过自己的已鉴权 HTTPS 网关发送查询。不会自动读取当前位置。移动端不传高德 key；宿主须有获权的 Web 服务账户，费用及配额由部署方控制。

```ts
import {createMapData} from 'sindremobile/map/data'
const places = createMapData(sendToMyAuthenticatedServer)
const hits = await places.geocode('深圳北站','深圳')
const address = await places.reverseGeocode(selectedGCJ02Point)
const nearby = await places.searchNearby('公园',selectedGCJ02Point,1500)
const inCity = await places.searchPlaces('公园','深圳')
const routes = await places.getRoute(fromGCJ02,toGCJ02,'walk') // 道路米数/预计秒数，不是直线距离
```

服务端 `createAmapDataServer({key: serverOnlyKey})` 从 `sindremobile/map/server` 按需导入，接收统一查询；只连固定的高德 HTTPS API，不接受自定义上游地址，不包含用户身份、参考位置以外的位置信息，错误不会回显凭证。服务端仍应按账户鉴权、限额并说明上游服务政策。路线数据支持步行/驾车；公交、骑行不能假装成驾车。参见高德[地理/逆地理编码](https://lbs.amap.com/api/webservice/guide/api/georegeo)、[POI](https://lbs.amap.com/api/webservice/guide/api-advanced/search)、[路径规划](https://lbs.amap.com/api/webservice/guide/api/direction)。

`createFence(center,200).update(fix)`（`sindremobile/map/fence`）对**用户主动提供的前台位置**判断环内/环外/不确定，WGS84/GCJ02 均可，中心与定位必须同坐标系。支持精度与边界迟滞，首条定位不当作越界事件。示例 `fix={latitude,longitude,crs:'GCJ02',accuracyMeters:10,time:Date.now()}`。不会自行申请定位、后台常驻、上传足迹或登记系统围栏；OS 后台围栏另需其官方宿主、明确授权及真机检验。

本轮用服务端协议夹具测字段、坐标、取消、拒绝、流量上限与围栏过界；没有调用付费地图账户，不能当作高德生产验收。
