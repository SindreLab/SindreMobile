import {execFileSync} from 'node:child_process'
import {copyFile,mkdir,writeFile} from 'node:fs/promises'
import {createPrivateKey, X509Certificate} from 'node:crypto'
import {join} from 'node:path'

/** 只构建桌面回环验证夹具。使用和 iOS Pod 完全相同的三个生产 Swift 文件及固定的 Apple X509 版本。 */
export async function buildAppleLocalFixture({tmp, root, sender, receiver}) {
  if (process.platform !== 'darwin') throw Error('Apple Network/Security 需要装有 Xcode 的 macOS；不能在 Linux 上冒充 Apple 验收。')
  const pkg=join(tmp,'apple-fixture'),sources=join(pkg,'Sources','Fixture')
  await mkdir(sources,{recursive:true})
  for(const file of ['LocalDeviceIdentity.swift','AppleLocalHTTPS.swift','ReceiptHTTPConnection.swift','AppleLocalSend.swift'])
    await copyFile(join(root,'templates/expo/modules/sindre-local-https/ios',file),join(sources,file))
  await copyFile(join(root,'qa/connect/LocalHttpsFixture.swift'),join(sources,'main.swift'))
  await writeFile(join(pkg,'Package.swift'), [
    '// swift-tools-version:6.2','import PackageDescription',
    'let package = Package(name:"LocalFixture",platforms:[.macOS(.v13)],products:[.executable(name:"Fixture",targets:["Fixture"])],',
    'dependencies:[.package(url:"https://github.com/apple/swift-certificates.git",exact:"1.23.1")],',
    'targets:[.executableTarget(name:"Fixture",dependencies:[.product(name:"X509",package:"swift-certificates")],swiftSettings:[.swiftLanguageMode(.v5)])])','',
  ].join('\n'))
  execFileSync('swift',['build','--package-path',pkg,'--jobs','2'],{stdio:'inherit',timeout:800000})
  const bin=execFileSync('swift',['build','--package-path',pkg,'--show-bin-path'],{encoding:'utf8'}).trim()
  // 构造一次性 OpenSSL 夹具产生的 X9.63 软件密钥；不调用产品身份生成，不触碰 Keychain。
  const j=createPrivateKey(receiver.key).export({format:'jwk'})
  const paths=['test-server.der','test-client.der','test-ec.raw'].map(f=>join(tmp,f))
  await Promise.all([
    writeFile(paths[0],new X509Certificate(receiver.cert).raw),
    writeFile(paths[1],new X509Certificate(sender.cert).raw),
    writeFile(paths[2],Buffer.concat([Buffer.from([4]),...['x','y','d'].map(k=>Buffer.from(j[k],'base64url'))]),{mode:0o600}),
  ])
  return {bin:join(bin,'Fixture'),args:[...paths,join(tmp,'incoming')]}
}
