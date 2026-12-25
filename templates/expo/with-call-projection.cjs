// 仅启用已锁定 react-native-webrtc 自带的前台服务能力；启动应用不会触发 MediaProjection。
module.exports = function withCallProjection(config) {
  const { withMainApplication } = require('expo/config-plugins')
  return withMainApplication(config, updated => {
    const result=updated.modResults
    const setting='com.oney.WebRTCModule.WebRTCModuleOptions.getInstance().enableMediaProjectionService = true'
    if(result.contents.includes(setting))return updated
    const before=/^[ \t]*super\.onCreate\(\);?\s*$/m
    if(!before.test(result.contents))throw Error('无法配置 Android 屏幕共享前台服务，请检查 MainApplication.onCreate。')
    result.contents=result.contents.replace(before,match=>match.trimEnd()+'\n    '+setting+(result.language==='java'?';':''))
    return updated
  })
}
