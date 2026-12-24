import Foundation
import CFNetwork
import Network
import Security

/// 已选手机文件的前台 HTTPS 客户端。与接收端共享系统 TLS/双向身份策略，不依赖通用 URLSession 凭据缓存。
final class AppleLocalSend: @unchecked Sendable {
  typealias Reply = ([String:Any]?) -> Void
  let queue: DispatchQueue
  private let local: LocalDeviceIdentity, peer: SecCertificate, target: String, port: UInt16, sourceRoot: URL
  private let progress: (Int64)->Void, onOpen:()->Void, diagnostic:(String)->Void
  private let lock = NSLock(), files = DispatchQueue(label:"dev.sindremobile.local-send-copy",qos:.utility)
  private var ended=false, used=false, offered=false
  private var connection:NWConnection?, network:NWPathMonitor?, finish:Reply?
  private var handle:FileHandle?, temp:URL?, payload=Data(), response=Data()
  private var requested:Int64=0, written:Int64=0, previous:Int64=0, uploadMode=false
  private var status:Int?, responseLength:Int?
  private var initialNetwork:Set<String>?, routeReady:((Bool)->Void)?

  init(queue:DispatchQueue,address:String,port:UInt16,local:LocalDeviceIdentity,peer:SecCertificate,timeout:Int,
       sourceRoot:URL,onOpen:@escaping()->Void = {},diagnostic:@escaping(String)->Void = {_ in},
       progress:@escaping(Int64)->Void) throws {
    guard port>0, (ReceiptLAN.isLoopback(address)||ReceiptLAN.isPrivate(address)), (1000...1800000).contains(timeout),
          local.der != (SecCertificateCopyData(peer) as Data) else {throw LocalReceiptError.invalid}
    self.queue=queue;self.target=address;self.port=port;self.local=local;self.peer=peer;self.progress=progress
    self.onOpen=onOpen;self.diagnostic=diagnostic;self.sourceRoot=sourceRoot.resolvingSymlinksInPath().standardizedFileURL
    queue.asyncAfter(deadline:.now() + .milliseconds(timeout)){[weak self] in self?.close()}
  }

  func ready(_ done:@escaping(Bool)->Void) {
    if ReceiptLAN.isLoopback(target){done(true);return}
    let watcher=NWPathMonitor();network=watcher;routeReady=done
    watcher.pathUpdateHandler={[weak self] path in
      guard let self,!self.isStopped else{return}
      let names=Set(ReceiptLAN.addresses(path).keys)
      if names.isEmpty || (self.initialNetwork != nil && self.initialNetwork != names){self.close();return}
      self.initialNetwork=names;let cb=self.routeReady;self.routeReady=nil;cb?(true)
    }
    watcher.start(queue:queue)
    queue.asyncAfter(deadline:.now()+4){[weak self] in if self?.routeReady != nil {self?.close()} }
  }

  private var isStopped:Bool {lock.lock();defer{lock.unlock()};return ended}

  func prepare(_ offer:String,_ done:@escaping Reply) {
    let data=Data(offer.utf8)
    guard !used,finish==nil,!isStopped,!data.isEmpty,data.count<=16384 else{done(nil);return}
    used=true;finish=done;payload=data;requested=Int64(data.count);uploadMode=false
    do{try begin("prepare-upload",query:[],type:"application/json")}catch{fail("prepare_setup")}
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
  func upload(session key:String,token:String,uri:String,size:Int64,_ done:@escaping Reply) {
    func valid(_ s:String)->Bool{ s.range(of:"^[A-Za-z0-9_.~-]{1,128}$",options:.regularExpression) != nil }
    guard offered,finish==nil,!isStopped,valid(key),valid(token),1...1073741824 ~= size,uri.utf8.count<=4096,
          let selected=URL(string:uri),selected.isFileURL,selected.host?.isEmpty != false,selected.query==nil,selected.fragment==nil else {done(nil);return}
    offered=false;requested=size;uploadMode=true;finish=done
    files.async{[weak self] in
      guard let self else{return}
      do{
        let copy=try self.snapshot(selected,size)
        self.queue.async{
          guard !self.isStopped else{try? FileManager.default.removeItem(at:copy);return}
          self.temp=copy
          do{
            self.handle=try FileHandle(forReadingFrom:copy)
            try self.begin("upload",query:[.init(name:"sessionId",value:key),.init(name:"fileId",value:"selected-file"),.init(name:"token",value:token)],
                           type:"application/octet-stream")
          }catch{self.fail("upload_setup")}
        }
      }catch{self.queue.async{self.fail("selected_file")}}
    }
  }

  /// 两个请求各自建立经系统验证的 TLS 连接，固定对端字面 IP，禁止重定向、公共 CA 替代和提前发送。
  private func begin(_ path:String,query:[URLQueryItem],type:String)throws{
    guard !isStopped,connection==nil,let identity=sec_identity_create(local.identity),let endpointPort=NWEndpoint.Port(rawValue:port) else{throw LocalReceiptError.invalid}
    let tls=NWProtocolTLS.Options(),options=tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(options,.TLSv12)
    sec_protocol_options_set_tls_resumption_enabled(options,false)
    sec_protocol_options_set_local_identity(options,identity)
    sec_protocol_options_set_peer_authentication_required(options,true)
    let selected=peer,peerDER=SecCertificateCopyData(peer) as Data,record=diagnostic
    sec_protocol_options_set_verify_block(options,{_,value,done in
      let trust=sec_trust_copy_ref(value).takeRetainedValue()
      guard SecTrustSetPolicies(trust,SecPolicyCreateSSL(true,nil))==errSecSuccess,
            SecTrustSetAnchorCertificates(trust,[selected] as CFArray)==errSecSuccess,
            SecTrustSetAnchorCertificatesOnly(trust,true)==errSecSuccess,SecTrustSetNetworkFetchAllowed(trust,false)==errSecSuccess,
            SecTrustEvaluateWithError(trust,nil),
            let leaf=(SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
            (SecCertificateCopyData(leaf) as Data)==peerDER else{record("server_trust");done(false);return}
      done(true)
    },queue)
    let parameters=NWParameters(tls:tls,tcp:NWProtocolTCP.Options())
    parameters.includePeerToPeer=false
    if !ReceiptLAN.isLoopback(target){parameters.prohibitedInterfaceTypes=[.cellular,.other]}
    let c=NWConnection(host:NWEndpoint.Host(target),port:endpointPort,using:parameters)
    var url=URLComponents();url.path="/api/localsend/v2/"+path;if !query.isEmpty{url.queryItems=query}
    let requestTarget=url.percentEncodedPath+(url.percentEncodedQuery.map{"?"+$0} ?? "")
    let host=(target.contains(":") ? "["+target+"]":target)+":"+String(port)
    let head=Data(("POST "+requestTarget+" HTTP/1.1\r\nHost: "+host+"\r\nConnection: close\r\nContent-Type: "+type+"\r\nContent-Length: "+String(requested)+"\r\nAccept-Encoding: identity\r\n\r\n").utf8)
    connection=c;written=0;previous=0;status=nil;responseLength=nil;response.removeAll()
    var started=false
    c.stateUpdateHandler={[weak self,weak c] state in
      guard let self,let c,self.connection===c else{return}
      switch state {
      case .ready:
        guard !started else{self.fail("unexpected_reconnect");return};started=true
        // TLS 握手结束再次确认实际叶证书，确保发送头部前已得到选中设备的身份。
        guard let meta=c.metadata(definition:NWProtocolTLS.definition) as? NWProtocolTLS.Metadata else{self.fail("tls_metadata");return}
        var leaf:Data?
        _=sec_protocol_metadata_access_peer_certificate_chain(meta.securityProtocolMetadata){item in
          if leaf==nil{leaf=SecCertificateCopyData(sec_certificate_copy_ref(item).takeRetainedValue()) as Data}
        }
        guard leaf==peerDER else{self.fail("peer_certificate");return}
        c.send(content:head,completion:.contentProcessed{[weak self,weak c] error in
          guard let self,let c,self.connection===c else{return}
          if error != nil{self.fail("write_header");return};self.sendBody(c)
        })
      case .failed(let error),.waiting(let error):self.fail("connection_"+Self.errorCode(error))
      case .cancelled:self.fail("connection_cancelled")
      default:break
      }
    }
    c.start(queue:queue)
  }

  /// 只报告系统错误类别与常量阶段；不打印地址、证书、密钥、请求或文件内容。
  private static func errorCode(_ error:NWError)->String{
    switch error{
    case .posix(let code):return "posix_"+String(code.rawValue)
    case .dns(let code):return "dns_"+String(code)
    case .tls(let code):return "tls_"+String(code)
    @unknown default:return "unknown"
    }
  }

  private func sendBody(_ c:NWConnection){
    guard connection===c,!isStopped else{return}
    if written==requested{readResponse(c);return}
    do{
      let block:Data
      if uploadMode{
        guard let handle,let bytes=try handle.read(upToCount:Int(min(65536,requested-written))),!bytes.isEmpty else{throw LocalReceiptError.invalid}
        block=bytes
      }else{block=payload}
      guard !block.isEmpty,Int64(block.count)<=requested-written else{throw LocalReceiptError.invalid}
      c.send(content:block,completion:.contentProcessed{[weak self,weak c] error in
        guard let self,let c,self.connection===c else{return}
        guard error==nil else{self.fail("write_body");return}
        self.written+=Int64(block.count)
        if self.uploadMode,self.written>=self.previous+262144||self.written==self.requested {
          self.previous=self.written;self.progress(self.written)
        }
        self.sendBody(c)
      })
    }catch{fail("read_snapshot")}
  }

  /// LocalSend 只需要小型 JSON/空响应。CFHTTPMessage 解析标准状态行，明确长度、不解压、不跟随其它地址。
  private func readResponse(_ c:NWConnection){
    c.receive(minimumIncompleteLength:1,maximumLength:8192){[weak self,weak c] data,_,ended,error in
      guard let self,let c,self.connection===c else{return}
      guard error==nil,let data,!data.isEmpty else{self.fail("read_response");return}
      self.response.append(data)
      if self.status==nil {
        if let cut=self.response.range(of:Data([13,10,13,10])){
          guard cut.upperBound<=16384 else{self.fail("response_header_too_large");return}
          let header=Data(self.response[..<cut.upperBound]);self.response=Data(self.response[cut.upperBound...])
          guard let (status,length)=Self.responseHeader(header) else{self.fail("response_header");return}
          self.status=status;self.responseLength=length
        }else{
          guard !ended,self.response.count<16384 else{self.fail("response_header");return}
          self.readResponse(c);return
        }
      }
      guard let status=self.status,let length=self.responseLength,self.response.count<=length else{self.fail("response_length");return}
      if self.response.count==length{
        guard let body=String(data:self.response,encoding:.utf8) else{self.fail("response_encoding");return}
        if !self.uploadMode{self.offered=status==200}
        self.complete(["status":status,"bytes":self.uploadMode ? self.written:Int64(0),"json":body]);return
      }
      guard !ended else{self.fail("response_truncated");return}
      self.readResponse(c)
    }
  }

  private static func responseHeader(_ header:Data)->(Int,Int)?{
    let parser=CFHTTPMessageCreateEmpty(nil,false).takeRetainedValue()
    let parsed=header.withUnsafeBytes{buffer->Bool in
      guard let bytes=buffer.bindMemory(to:UInt8.self).baseAddress else{return false}
      return CFHTTPMessageAppendBytes(parser,bytes,buffer.count)
    }
    guard parsed,CFHTTPMessageIsHeaderComplete(parser) else{return nil}
    let status=CFHTTPMessageGetResponseStatusCode(parser)
    guard (200...599).contains(status),
          let text=String(data:header,encoding:.ascii) else{return nil}
    let lines=text.components(separatedBy:"\r\n"),first=(lines.first ?? "").split(separator:" ")
    guard first.count>=2,first[0]=="HTTP/1.1"||first[0]=="HTTP/1.0" else{return nil}
    var lengths:[String]=[]
    for line in lines.dropFirst() where !line.isEmpty {
      guard line.first != " ",line.first != "\t",let colon=line.firstIndex(of:":") else{return nil}
      let name=line[..<colon].lowercased(),value=line[line.index(after:colon)...].trimmingCharacters(in:.whitespaces)
      guard !name.isEmpty,name==name.trimmingCharacters(in:.whitespaces),name != "transfer-encoding",
            name != "content-encoding"||value.lowercased()=="identity" else{return nil}
      if name=="content-length"{lengths.append(value)}
    }
    if status==204{return lengths.isEmpty||lengths==["0"] ? (status,0):nil}
    guard lengths.count==1,let text=lengths.first,!text.isEmpty,text.count<=5,
          text.utf8.allSatisfy({$0>=48&&$0<=57}),let length=Int(text),length<=16384 else{return nil}
    return (status,length)
  }

  private func fail(_ stage:String){diagnostic(stage);complete(nil)}
  private func complete(_ value:[String:Any]?){
    let c=connection;connection=nil;c?.stateUpdateHandler=nil;c?.cancel()
    try? handle?.close();handle=nil
    if let temp{try? FileManager.default.removeItem(at:temp)};temp=nil
    payload.removeAll();response.removeAll();status=nil;responseLength=nil
    let cb=finish;finish=nil;cb?(value)
  }
  func close(){
    lock.lock();if ended{lock.unlock();return};ended=true;lock.unlock()
    let cb=routeReady;routeReady=nil;cb?(false);network?.cancel();network=nil
    complete(nil)
  }
}
