import Foundation
import Network
import Security

// 仅限本机回环的桌面验收驱动。使用临时软件测试身份，不访问默认 Keychain、信任库或物理网络。
let args = CommandLine.arguments
guard args.count == 5 || args.count == 8 else { exit(2) }
func input(_ n: Int) throws -> Data { try Data(contentsOf:URL(fileURLWithPath:args[n])) }
guard let own = SecCertificateCreateWithData(nil,try input(1) as CFData),
      let source = SecCertificateCreateWithData(nil,try input(2) as CFData) else { exit(3) }
let privateKey = SecKeyCreateWithData(try input(3) as CFData,
  [kSecAttrKeyClass:kSecAttrKeyClassPrivate, kSecAttrKeyType:kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits:256] as CFDictionary,nil)
guard let privateKey, let identity = SecIdentityCreate(nil,own,privateKey) else { exit(4) }
let local = LocalDeviceIdentity(certificate:own,identity:identity)
let queue = DispatchQueue(label:"sindre.local.receipt.qa")
func say(_ parts: [String]) {
  let line = parts.map { Data($0.utf8).base64EncodedString() }.joined(separator:"\t") + "\n"
  FileHandle.standardOutput.write(Data(line.utf8))
}
if args.count == 8 {
  guard args[5]=="send",let port=UInt16(args[6]) else {exit(6)}
  let file=URL(fileURLWithPath:args[7])
  let client=try AppleLocalSend(queue:queue,address:"127.0.0.1",port:port,local:local,peer:source,timeout:90000,
    sourceRoot:file.deletingLastPathComponent(),onOpen:{say(["open"])},diagnostic:{stage in FileHandle.standardError.write(Data(("Apple send: "+stage+"\n").utf8))},progress:{n in say(["progress",String(n)])})
  queue.async {client.ready{ok in say([ok ? "ready" : "error"])}}
  while let line=readLine(){
    let parts=line.components(separatedBy:"\t").map{String(decoding:Data(base64Encoded:$0) ?? Data(),as:UTF8.self)}
    func output(_ r:[String:Any]?){guard let r else{say(["error"]);return};say(["reply",String(describing:r["status"]!),r["json"] as? String ?? "",String(describing:r["bytes"]!)])}
    if parts.count==2 && parts[0]=="offer"{queue.async{client.prepare(parts[1],output)}}
    if parts.count==4 && parts[0]=="upload",let size=Int64(parts[3]){
      queue.async{client.upload(session:parts[1],token:parts[2],uri:file.absoluteString,size:size,output)}
    }
  }
  queue.sync{client.close()};exit(0)
}
let server = AppleLocalHTTPS(queue:queue,address:"127.0.0.1",local:local,peer:source,cache:URL(fileURLWithPath:args[4],isDirectory:true),
  emit:{ e in
    guard let k = e["kind"] as? String, let id = e["id"] as? String else { return }
    if k=="request" { say([k,id,e["method"] as? String ?? "",e["path"] as? String ?? "",e["peer"] as? String ?? "",e["json"] as? String ?? ""]) }
    else if k=="progress" || k=="stored" { say([k,id,String(e["size"] as? Int ?? -1),e["digest"] as? String ?? "",e["uri"] as? String ?? ""]) }
    else if k=="ended" { say([k,id]) }
  },ended:{})
queue.async { server.listen(port:0,timeout:120000) { result in
  switch result { case .success(let p): say(["ready",String(p)]); case .failure: exit(5) }
} }
while let line = readLine() {
  let parts = line.components(separatedBy:"\t").map { String(decoding:Data(base64Encoded:$0) ?? Data(),as:UTF8.self) }
  if parts.first=="stop" { break }
  queue.async {
    if parts.count >= 3, let n = Int(parts[2]) {
      if parts[0]=="allow" { server.authorize(parts[1],length:n) }
      else if parts[0]=="reply" { server.reply(parts[1],status:n,json:parts.count>3 ? parts[3] : "") }
    }
  }
}
queue.sync { server.close() }
