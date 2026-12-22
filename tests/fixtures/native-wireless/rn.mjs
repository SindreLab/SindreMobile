// 完全合成的操作系统。没有任何网络、硬件或设置访问。
export const Platform={OS:process.env.FIXTURE_OS,Version:34},calls=[],grants=new Set(),listeners=new Set()
const perms=['CAMERA','ACCESS_FINE_LOCATION','ACCESS_COARSE_LOCATION','RECORD_AUDIO','BLUETOOTH_SCAN','BLUETOOTH_CONNECT']
export const PermissionsAndroid={
  PERMISSIONS:Object.fromEntries(perms.map(x=>[x,x])),RESULTS:{GRANTED:'granted'},
  async check(x){calls.push(['check',x]);return grants.has(x)},
  async requestMultiple(list){calls.push(['request',...list]);if(!refused)list.forEach(p=>grants.add(p))
    return Object.fromEntries(list.map(x=>[x,refused?'denied':'granted']))},
}
let refused=false
export const setRefusal=(value)=>{refused=value}
export const AppState={currentState:'active',addEventListener:(_,f)=>{listeners.add(f);return {remove(){listeners.delete(f)}}}}
export const Linking={
  async openSettings(){calls.push(['settings'])},
  async sendIntent(x){calls.push(['intent',x])},
}
