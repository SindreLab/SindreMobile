# 地图、定位与导航
中国大陆优先、极简 API、少依赖、统一平台能力。优先高德地图作为可选地图服务商；基础定位优先系统或小程序定位接口，不强制依赖地图 SDK。区分获取定位、地图展示、外部应用启动与导航。
候选 API：location.get/watch/getAddress/openSettings/addGeofence；map.search/searchNearby/open/navigate/getRoute/getDistance/pickLocation/geocode/reverseGeocode。map.open({provider:"amap"}) 启动高德地图；map.navigate("深圳北站") 默认按配置选择可用地图，支持显式 provider、目的地坐标、驾车/步行/骑行等模式。未安装时提供用户可选的网页或其他地图，不静默跳转。小程序使用平台允许的定位与地图接口，外部应用启动受限时统一提示。
候选组件：MapView、LocationPicker、NavigationButton、NearbyPlaces。默认权限引导、定位状态、精度、加载和失败反馈；后台定位和围栏需独立授权、明确用途及停止机制。
坐标必须标记 WGS84/GCJ02/BD09，国内地图坐标转换明确且符合服务商规则，避免重复转换；距离计算区分直线与路线。高德、腾讯、百度等通过 provider 适配按需引入，优先高德，避免同时打包多个 SDK。密钥按服务商规则限制应用/域名，服务端密钥不得打包。定位数据最小化，不默认上传或持续跟踪；地理编码等联网服务明确说明。
复用 hardware/location，地图服务按需置于 src/map，避免重复实现。P1 系统定位、权限、外部地图跳转；P2 高德地图组件、搜索、路线、地理编码及围栏。验证中国大陆网络、无 GMS Android、iOS、小程序、权限拒绝、未安装高德、坐标一致性、离线和三端编译。[location.get() 前台单次定位](LOCATION_SYSTEM.md) 已有系统接口；外部地图、导航、地址反查及围栏仍为规划，不能当作已接入。
