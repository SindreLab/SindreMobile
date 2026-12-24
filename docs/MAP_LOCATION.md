# 地图、定位与导航
中国大陆优先、极简 API、少依赖、统一平台能力。优先高德地图作为可选地图服务商；基础定位优先系统或小程序定位接口，不强制依赖地图 SDK。区分获取定位、地图展示、外部应用启动与导航。
候选 API：location.get/watch/getAddress/openSettings/addGeofence；map.search/searchNearby/open/navigate/getRoute/getDistance/pickLocation/geocode/reverseGeocode。map.open({provider:"amap"}) 启动高德地图；map.navigate("深圳北站") 默认按配置选择可用地图，支持显式 provider、目的地坐标、驾车/步行/骑行等模式。未安装时提供用户可选的网页或其他地图，不静默跳转。小程序使用平台允许的定位与地图接口，外部应用启动受限时统一提示。
候选组件：MapView、LocationPicker、NavigationButton、NearbyPlaces。默认权限引导、定位状态、精度、加载和失败反馈；后台定位和围栏需独立授权、明确用途及停止机制。
坐标必须标记 WGS84/GCJ02/BD09，国内地图坐标转换明确且符合服务商规则，避免重复转换；距离计算区分直线与路线。高德、腾讯、百度等通过 provider 适配按需引入，优先高德，避免同时打包多个 SDK。密钥按服务商规则限制应用/域名，服务端密钥不得打包。定位数据最小化，不默认上传或持续跟踪；地理编码等联网服务明确说明。
复用 hardware/location，地图服务按需置于 src/map，避免重复实现。P1 系统定位、权限、外部地图跳转；P2 高德地图组件、搜索、路线、地理编码及围栏。验证中国大陆网络、无 GMS Android、iOS、小程序、权限拒绝、未安装高德、坐标一致性、离线和三端编译。[location.get() 前台单次定位](LOCATION_SYSTEM.md) 已有系统接口；下文列出实际已接入的外部地图功能；路线数据、地址反查及围栏仍未实现。

## 本版本可调用的接口

`import { map } from "sindremobile/map"`；用户点按时 `await map.open({name, latitude, longitude, crs:"GCJ02"})` 或 `await map.route(from, to, "walk")`。浏览器／原生通过高德官方 HTTPS 查看地图；微信只走 `wx.openLocation`，不能用地点预览伪装路线成功。标记区分 GCJ02/WGS84；路线两端必须是已知 GCJ02，库不猜坐标系。调用成功表示移交，不是导航、到达或物理定位成功。

参考：[高德标点](https://lbs.amap.com/api/uri-api/guide/mobile-web/point)、[高德路线](https://lbs.amap.com/api/uri-api/guide/travel/route)、[微信打开位置](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.openLocation.html)。`map.search(keyword,{city,center?})` 由用户触发去[高德搜索页](https://lbs.amap.com/api/uri-api/guide/search/search)，不伪装成已拿到 POI 列表。`map.navigate(from,to,mode)` 明确请求唤起地图；是否安装、是否开始行程不能由应用判定。`map.pickLocation()` 只在支持的微信宿主打开系统选点，`map.getDistance(from,to)` 是同坐标系球面近似距离（米），不是路线里程。尚无真实手机导航、商户 API 密钥、地址反查或围栏验收。
