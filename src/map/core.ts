import { NativeIssue, optional } from '../platform/wechat.ts'

export type Place = { name: string; latitude: number; longitude: number; crs: 'GCJ02' | 'WGS84' }
export type RouteMode = 'walk'|'car'|'bus'|'ride'
interface Host {
  platform: string
  place?(point: Place): Promise<void>
  pick?():Promise<Place>
  openHTTPS?(url: string): Promise<void>
}
function point(p: Place): Place {
  if (!p || typeof p.name!=='string' || !p.name.trim() || p.name.length>100 || /[\u0000-\u001f\u007f]/.test(p.name) ||
      !Number.isFinite(p.latitude)||Math.abs(p.latitude)>90 || !Number.isFinite(p.longitude)||Math.abs(p.longitude)>180 || !['GCJ02','WGS84'].includes(p.crs))
    throw new NativeIssue('execution_failed','请提供名称、有效经纬度及其真实坐标系。')
  return {...p,name:p.name.trim()}
}
const encoded = encodeURIComponent
/** 纯链接构造：不联网、不开地图、不会悄悄把 WGS84 改标 GCJ02。 */
export function markerURL(place: Place) {
  const p=point(place)
  return 'https://uri.amap.com/marker?position='+p.longitude+','+p.latitude+'&name='+encoded(p.name)+'&coordinate='+(p.crs==='GCJ02'?'gaode':'wgs84')+'&src=SindreMobile&callnative=0'
}
/** 高德路线接口使用 GCJ02。显式的起、终点防止供应商自动代入当前位置。 */
export function routeURL(from: Place,to: Place,mode: RouteMode='walk') {
  const a=point(from),b=point(to)
  if(a.crs!=='GCJ02'||b.crs!=='GCJ02')throw new NativeIssue('unsupported','两端路线点须为 GCJ02；本库不会猜测或转换坐标。')
  if(!['walk','car','bus','ride'].includes(mode))throw new NativeIssue('execution_failed','路线方式无效。')
  const item=(p:Place)=>p.longitude+','+p.latitude+','+encoded(p.name.replace(/,/g,'，'))
  return 'https://uri.amap.com/navigation?from='+item(a)+'&to='+item(b)+'&mode='+mode+'&src=SindreMobile&callnative=0'
}
/** 高德公开搜索页面；要求显式城市或中心，不借用用户当前位置。 */
export function searchURL(keyword:string,region:{city?:string;center?:Place}){
 if(typeof keyword!=='string'||!keyword.trim()||keyword.length>80||(!region?.city&&!region?.center))throw new NativeIssue('execution_failed','请输入关键词和城市或中心点。')
 let u='https://uri.amap.com/search?keyword='+encoded(keyword.trim())+'&src=SindreMobile&callnative=0'
 if(region.city){if(typeof region.city!=='string'||region.city.length>80||!region.city.trim())throw new NativeIssue('execution_failed','城市无效。');u+='&city='+encoded(region.city.trim())}
 if(region.center){const p=point(region.center);if(p.crs!=='GCJ02')throw new NativeIssue('unsupported','高德中心点须为 GCJ02。');u+='&center='+p.longitude+','+p.latitude}
 return u
}
/** 同坐标系两点间的近似球面距离（米），非道路或导航里程。 */
export function getDistance(from:Place,to:Place){
 const a=point(from),b=point(to)
 if(a.crs!==b.crs)throw new NativeIssue('unsupported','不能混用坐标系计算距离。')
 const rad=Math.PI/180,dlat=(b.latitude-a.latitude)*rad,dlon=(b.longitude-a.longitude)*rad
 const h=Math.sin(dlat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dlon/2)**2
 return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))
}
export function createMap(current:()=>Host) {
  return {
    getDistance,
    search(keyword:string,region:{city?:string;center?:Place}){const h=current();return optional('map.search',h,async()=>{const url=searchURL(keyword,region);if(!h.openHTTPS)throw new NativeIssue('unsupported');return h.openHTTPS(url)})},
    pickLocation(){const h=current();return optional('map.pickLocation',h,async()=>{if(!h.pick)throw new NativeIssue('unsupported','当前端没有系统选点器。');return point(await h.pick())})},
    /** 用户明确选择「尝试唤起地图」；供应商可能仍显示网页，不能宣称系统一定有高德。 */
    navigate(from:Place,to:Place,mode:RouteMode='walk'){const h=current();return optional('map.navigate',h,async()=>{const url=routeURL(from,to,mode);if(!h.openHTTPS)throw new NativeIssue('unsupported','当前端不能唤起高德路线。');return h.openHTTPS(url.replace('callnative=0','callnative=1'))})},
    /** 用户手势中打开位置；成功表示请求提交，不代表导航或定位成功。 */
    open(place:Place){const h=current(); return optional('map.open',h,async()=>{
      const p=point(place)
      if(h.place){if(p.crs!=='GCJ02')throw new NativeIssue('unsupported','微信地图标记要求 GCJ02，未发送不同坐标系的点。');return h.place(p)}
      if(!h.openHTTPS)throw new NativeIssue('unsupported')
      return h.openHTTPS(markerURL(p))
    })},
    /** 打开路线预览（不是导航已经开始）；无此能力时可由用户另选“打开终点”。 */
    route(from:Place,to:Place,mode:RouteMode='walk'){const h=current();return optional('map.route',h,async()=>{
      const url=routeURL(from,to,mode)
      if(!h.openHTTPS)throw new NativeIssue('unsupported','当前平台不能打开该路线预览，可手动打开终点。')
      return h.openHTTPS(url)
    })},
  }
}

// 地理服务与纯前台围栏共享同一坐标检查，不自行转换坐标系。
export {point as checkedPlace}
