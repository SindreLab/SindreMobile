import Foundation
import Security
import Network

/// 已选手机文件的系统 HTTPS 客户端。单任务、单一已选设备；不跟随跳转，不用环境代理或公共 CA 替代设备匹配。
final class AppleLocalSend: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate, @unchecked Sendable {
  typealias Reply = ([String:Any]?) -> Void
  let queue: DispatchQueue
  private let local: LocalDeviceIdentity, peer: SecCertificate, root: URL, progress: (Int64)->Void, sourceRoot: URL
  private let onOpen:()->Void
  private let lock = NSLock(), files = DispatchQueue(label:"dev.sindremobile.local-send-copy",qos:.utility)
  private var ended = false, used = false, offered = false
  private var session: URLSession?, transfer: URLSessionTask?, network: NWPathMonitor?, finish: Reply?
  private var buffer = Data(), requested: Int64 = 0, previous: Int64 = 0, uploaded: Int64 = 0
  private var temp: URL?, status = 0
  private var initialNetwork: Set<String>?, routeReady: ((Bool)->Void)?
  private var target: String

  init(queue:DispatchQueue,address:String,port:UInt16,local:LocalDeviceIdentity,peer:SecCertificate,timeout:Int,
       sourceRoot:URL,onOpen:@escaping()->Void = {},progress:@escaping(Int64)->Void) throws {
    guard port>0, (ReceiptLAN.isLoopback(address)||ReceiptLAN.isPrivate(address)), (1000...1800000).contains(timeout),
          local.der != (SecCertificateCopyData(peer) as Data) else {throw LocalReceiptError.invalid}
    var components=URLComponents();components.scheme="https";components.host=address.contains(":") ? "["+address+"]" : address;components.port=Int(port)
    guard let u=components.url else {throw LocalReceiptError.invalid}
    self.queue=queue;self.root=u;self.target=address;self.local=local;self.peer=peer;self.progress=progress
    self.onOpen=onOpen;self.sourceRoot=sourceRoot.resolvingSymlinksInPath().standardizedFileURL
    super.init()
    let config=URLSessionConfiguration.ephemeral
    config.urlCache=nil;config.urlCredentialStorage=nil;config.httpCookieStorage=nil;config.httpShouldSetCookies=false
    config.connectionProxyDictionary=[:];config.allowsCellularAccess=false;config.waitsForConnectivity=false
    config.tlsMinimumSupportedProtocolVersion = .TLSv12
    config.timeoutIntervalForRequest=60;config.timeoutIntervalForResource=Double(timeout)/1000
    let bridge=OperationQueue();bridge.maxConcurrentOperationCount=1;bridge.underlyingQueue=queue
    session=URLSession(configuration:config,delegate:self,delegateQueue:bridge)
    queue.asyncAfter(deadline:.now() + .milliseconds(timeout)){[weak self] in self?.close()}
  }
  func ready(_ done:@escaping(Bool)->Void) {
    if ReceiptLAN.isLoopback(target){done(true);return}
    let watcher=NWPathMonitor();network=watcher;routeReady=done
    watcher.pathUpdateHandler={[weak self] path in
      guard let self, !self.isStopped else {return}
      let names=Set(ReceiptLAN.addresses(path).keys)
      if names.isEmpty || (self.initialNetwork != nil && self.initialNetwork != names){self.close();return}
      self.initialNetwork=names;let cb=self.routeReady;self.routeReady=nil;cb?(true)
    }
    watcher.start(queue:queue)
    queue.asyncAfter(deadline:.now()+4){[weak self] in if self?.routeReady != nil {self?.close()} }
  }

  private var isStopped: Bool {lock.lock();defer{lock.unlock()};return ended}
  private func request(_ path:String, query:[URLQueryItem]=[],type:String,length:Int64) throws -> URLRequest {
    var c=URLComponents(url:root.appendingPathComponent("api/localsend/v2/"+path),resolvingAgainstBaseURL:false)!
    if !query.isEmpty{c.queryItems=query}
    guard let url=c.url,!isStopped else {throw LocalReceiptError.invalid}
    var r=URLRequest(url:url);r.httpMethod="POST";r.setValue(type,forHTTPHeaderField:"Content-Type")
    r.setValue(String(length),forHTTPHeaderField:"Content-Length");r.setValue("identity",forHTTPHeaderField:"Accept-Encoding")
    return r
  }
  func prepare(_ offer:String,_ done:@escaping Reply) {
    do {
      let b=Data(offer.utf8)
      guard !used,!b.isEmpty,b.count<=16384,let s=session else {throw LocalReceiptError.invalid}
      let req=try request("prepare-upload",type:"application/json",length:Int64(b.count))
      used=true;let t=s.uploadTask(with:req,from:b);finish=done;transfer=t;t.resume()
    }catch{done(nil)}
  }
  /// 官方选取器自己的缓存，或由系统实际授予 security scope 的 URL。不接受任意沙盒路径。
  private func snapshot(_ chosen:URL,_ size:Int64)throws->URL{
    let external=chosen.startAccessingSecurityScopedResource()
    defer{if external{chosen.stopAccessingSecurityScopedResource()}}
    let src=chosen.resolvingSymlinksInPath().standardizedFileURL
    // UIDocumentPicker(asCopy:true) 的选择由系统放进应用临时 Inbox；不要把整个沙盒当作授权来源。
    let fm=FileManager.default, tmp=fm.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
    let docs=try fm.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:false).resolvingSymlinksInPath().standardizedFileURL
    let relative=src.path.hasPrefix(tmp.path+"/") ? String(src.path.dropFirst(tmp.path.count+1)) : ""
    let parts=relative.split(separator:"/")
    let systemCopy=(parts.count>=2 && (parts[0].hasSuffix("-Inbox") || parts[0]=="DocumentPicker")) || src.path.hasPrefix(docs.appendingPathComponent("Inbox").path+"/")
    guard external || systemCopy || src.path.hasPrefix(sourceRoot.path+"/"),try src.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile==true else {throw LocalReceiptError.invalid}
    let copied=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    guard FileManager.default.createFile(atPath:copied.path,contents:nil,attributes:[.posixPermissions:0o600]) else {throw LocalReceiptError.unavailable}
    var keep=false
    defer{if !keep{try? FileManager.default.removeItem(at:copied)}}
    let inp=try FileHandle(forReadingFrom:src);onOpen();defer{try? inp.close()}
    let out=try FileHandle(forWritingTo:copied);defer{try? out.close()}
    var pos:Int64=0
    while pos<size {
      guard !isStopped,let b=try inp.read(upToCount:Int(min(65536,size-pos))),!b.isEmpty else {throw LocalReceiptError.invalid}
      try out.write(contentsOf:b);pos+=Int64(b.count)
    }
    guard !isStopped,(try inp.read(upToCount:1))?.isEmpty != false else {throw LocalReceiptError.invalid}
    keep=true;return copied
  }
  func upload(session key:String,token:String,uri:String,size:Int64,_ done:@escaping Reply){
    func valid(_ s:String)->Bool{ s.range(of:"^[A-Za-z0-9_.~-]{1,128}$",options:.regularExpression) != nil }
    guard offered,finish==nil,valid(key),valid(token),1...1073741824 ~= size,uri.utf8.count<=4096,
          let selected=URL(string:uri),selected.isFileURL,selected.host?.isEmpty != false,selected.query==nil,selected.fragment==nil else {done(nil);return}
    offered=false;requested=size;uploaded=0;previous=0;finish=done
    files.async{[weak self] in
      guard let self else{return}
      do{
        let copy=try self.snapshot(selected,size)
        self.queue.async{
          guard !self.isStopped,let s=self.session else {try? FileManager.default.removeItem(at:copy);self.complete(nil);return}
          self.temp=copy
          do {
            let req=try self.request("upload",query:[.init(name:"sessionId",value:key),.init(name:"fileId",value:"selected-file"),.init(name:"token",value:token)],
                                     type:"application/octet-stream",length:size)
            let t=s.uploadTask(with:req,fromFile:copy);self.transfer=t;t.resume()
          }catch{self.complete(nil)}
        }
      }catch{self.queue.async{self.complete(nil)}}
    }
  }
  private func complete(_ value:[String:Any]?){transfer=nil;let cb=finish;finish=nil
    if let temp{try? FileManager.default.removeItem(at:temp)};temp=nil;buffer.removeAll();status=0;cb?(value)}
  func close(){lock.lock();if ended{lock.unlock();return};ended=true;lock.unlock()
    let cb=routeReady;routeReady=nil;cb?(false);network?.cancel();network=nil
    transfer?.cancel();session?.invalidateAndCancel();session=nil;complete(nil)}

  private func choose(_ c:URLAuthenticationChallenge,_ done:(URLSession.AuthChallengeDisposition,URLCredential?)->Void){
    if isStopped || c.previousFailureCount>0 {done(.cancelAuthenticationChallenge,nil);return}
    switch c.protectionSpace.authenticationMethod {
    case NSURLAuthenticationMethodClientCertificate: done(.useCredential,URLCredential(identity:local.identity,certificates:[local.certificate],persistence:.forSession))
    case NSURLAuthenticationMethodServerTrust:
      guard let t=c.protectionSpace.serverTrust,SecTrustSetPolicies(t,SecPolicyCreateSSL(true,nil))==errSecSuccess,
            SecTrustSetAnchorCertificates(t,[peer] as CFArray)==errSecSuccess,SecTrustSetAnchorCertificatesOnly(t,true)==errSecSuccess,
            SecTrustSetNetworkFetchAllowed(t,false)==errSecSuccess,SecTrustEvaluateWithError(t,nil),
            let leaf=(SecTrustCopyCertificateChain(t) as? [SecCertificate])?.first,
            (SecCertificateCopyData(leaf) as Data)==(SecCertificateCopyData(peer) as Data) else {done(.cancelAuthenticationChallenge,nil);return}
      done(.useCredential,URLCredential(trust:t))
    default:done(.cancelAuthenticationChallenge,nil)
    }
  }
  func urlSession(_ session:URLSession,didReceive challenge:URLAuthenticationChallenge,
                  completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void){choose(challenge,completionHandler)}
  func urlSession(_ session:URLSession,task:URLSessionTask,didReceive challenge:URLAuthenticationChallenge,
                  completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void){choose(challenge,completionHandler)}
  func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,
                  completionHandler:@escaping(URLRequest?)->Void){completionHandler(nil)}
  func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive response:URLResponse,
                  completionHandler:@escaping(URLSession.ResponseDisposition)->Void){
    guard transfer===dataTask,let response=response as? HTTPURLResponse, response.expectedContentLength<=16384 else {completionHandler(.cancel);return}
    status=response.statusCode;completionHandler(.allow)
  }
  func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive data:Data){
    guard transfer===dataTask,buffer.count+data.count<=16384 else {dataTask.cancel();return};buffer.append(data)
  }
  func urlSession(_ session:URLSession,task:URLSessionTask,didSendBodyData bytesSent:Int64,totalBytesSent:Int64,totalBytesExpectedToSend:Int64){
    guard transfer===task,requested>0,totalBytesSent>=uploaded,totalBytesSent<=requested else{return};uploaded=totalBytesSent
    if totalBytesSent>=previous+262144 || totalBytesSent==requested{previous=totalBytesSent;progress(totalBytesSent)}
  }
  func urlSession(_ session:URLSession,task:URLSessionTask,didCompleteWithError error:Error?){
    guard transfer===task else{return}
    // 实际发送字节独立于进度合并回调的最后到达时间。
    let sent=task.countOfBytesSent
    guard error==nil,!isStopped,status>=100,requested==0||sent==requested else {complete(nil);return}
    if requested==0{offered=status==200}
    complete(["status":status,"bytes":requested==0 ? Int64(0):sent,"json":String(data:buffer,encoding:.utf8) ?? ""])
  }
}
