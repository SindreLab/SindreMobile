import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {exportNativeBundle,nativeEnvironment,prepareNativeProject} from '../cli/native.mjs'
const root=fileURLToPath(new URL('../',import.meta.url)),work=mkdtempSync(join(tmpdir(),'sm-wireless-hermes-'))
try{
  const host=join(work,'project'),env=nativeEnvironment(),expo=prepareNativeProject(root,host,env,{install:false})
  // 仅消费公开入口，未注册驱动、未调用能力；这是编译证明，不是射频验收。
  writeFileSync(join(host,'index.js'),`
    import {alarm,notification,calendar,contacts,background,timer,apps,device,haptics,screen,usb,infrared,flashlight,wifi,bluetooth,permission,nfc,biometric,sensor} from 'sindremobile';
    import {wifi as wifiDirect} from 'sindremobile/hardware/wifi';
    import {bluetooth as bleDirect} from 'sindremobile/hardware/bluetooth';
    import {permission as permissionDirect} from 'sindremobile/system/permission';
    import {setNativeWirelessHosts} from 'sindremobile/hardware/wireless';
    import {setExpoBiometricHost} from 'sindremobile/hardware/biometric';
    import {setNativeNfcHost} from 'sindremobile/hardware/nfc';
    import {sensor as sensorDirect,setExpoSensorHost} from 'sindremobile/hardware/sensor';
    import {device as devDirect,setNativeControlHosts} from 'sindremobile/hardware/controls';
    import {usb as usbDirect,setNativePeripheralHost} from 'sindremobile/hardware/peripherals';
    globalThis.__sindreWirelessEvidence={alarm,notification,calendar,contacts,background,timer,apps,device,haptics,screen,usb,infrared,flashlight,devDirect,usbDirect,setNativeControlHosts,setNativePeripheralHost,sensor,sensorDirect,setExpoSensorHost,nfc,biometric,setExpoBiometricHost,setNativeNfcHost,wifi,bluetooth,permission,wifiDirect,bleDirect,permissionDirect,setNativeWirelessHosts};`)
  for(const platform of ['android','ios']){
    const out=join(work,platform);exportNativeBundle(host,expo,platform,out,env)
    const metadata=JSON.parse(readFileSync(join(out,'metadata.json'),'utf8')),key=metadata.fileMetadata[platform].bundle
    assert.match(key,/\.hbc$/)
    const map=JSON.parse(readFileSync(join(out,key+'.map'),'utf8')),sources=map.sources.map(x=>x.replaceAll('\\','/'))
    for(const x of ['system/apps/index.native.ts','system/personal/index.native.ts','system/background/index.ts','system/notification/schedule.ts','system/timer/index.ts','hardware/controls/index.native.ts','hardware/peripherals/index.native.ts','hardware/sensor/index.native.ts','hardware/bluetooth/native-gatt.native.ts','hardware/bluetooth/index.native.ts','hardware/biometric/index.native.ts','hardware/nfc/index.native.ts','hardware/wifi/index.native.ts','hardware/wireless/index.ts','system/permission/index.native.ts']){
      const p='src/'+x,k=sources.findIndex(s=>s===p||s.endsWith('/'+p))
      assert.notEqual(k,-1,p);assert.equal(map.sourcesContent[k],readFileSync(join(root,p),'utf8'))
    }
    assert(!sources.some(p=>p.includes('node_modules/@tarojs/')||p.includes('node_modules/react-native-wifi-reborn/')
      ||p.includes('node_modules/sindremobile-peripherals/')||p.includes('node_modules/expo-haptics/')||p.includes('node_modules/expo-battery/')||p.includes('node_modules/expo-brightness/')||p.includes('node_modules/expo-sensors/')||p.includes('node_modules/expo-local-authentication/')||p.includes('node_modules/react-native-nfc-manager/')||p.includes('node_modules/react-native-ble-manager/')
      ||p.includes('node_modules/react-native-permissions/')||p.includes('node_modules/react-native-ble-plx/')))
    console.log(JSON.stringify({platform,bytes:readFileSync(join(out,key)).length,verified:'15 SDK entry contents',runtime:'not-run',realHardware:false}))
  }
}finally{rmSync(work,{recursive:true,force:true})}
