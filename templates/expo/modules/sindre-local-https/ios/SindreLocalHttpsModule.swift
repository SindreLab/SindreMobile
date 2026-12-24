import ExpoModulesCore
import Foundation
import Network
import UIKit

/// 同 Android 的事件/授权接口；所有网络和文件状态共用一条串行队列，退后台立即停止。
public final class SindreLocalHttpsModule: Module {
  private let work = DispatchQueue(label:"dev.sindremobile.local-receipt",qos:.utility)
  private var current: AppleLocalHTTPS?
  private var generation = 0
  private var sender:(String,AppleLocalSend)?
  private func clearSender(_ id:String?=nil){guard let (active,s)=sender,id==nil||id==active else{return};sender=nil;s.close()}

  public func definition() -> ModuleDefinition {
    Name("SindreLocalHttps")
    Events("localRequest","localProgress")
    // TN3179: 单纯接受传入 TCP 不要求额外系统弹窗。Bonjour 浏览使用独立权限与文案。
    Function("needsLocalPermission") { false }
    AsyncFunction("getLocalAddress") { (promise:Promise) in
      self.work.async { ReceiptLAN.pathOnce(on:self.work) { path in promise.resolve(path.flatMap(ReceiptLAN.preferred)) } }
    }
    AsyncFunction("getIdentity") { () throws -> [String:String] in try LocalDeviceIdentity.load().publicInfo }
    OnAppEntersBackground { self.work.async { self.generation += 1; self.current?.close();self.clearSender() } }
    OnDestroy { self.work.async { self.generation += 1; self.current?.close();self.clearSender() } }
    AsyncFunction("start") { (address:String, port:Int, pem:String, fingerprint:String, ms:Int, promise:Promise) in
      // UI 状态在主线程读取；页面打开期间若已后台，不能启动监听。
      DispatchQueue.main.async {
        guard UIApplication.shared.applicationState == .active else { promise.reject("E_NOT_ACTIVE","请先回到前台"); return }
        self.work.async {
          do {
            guard self.current == nil, let chosen = UInt16(exactly:port),
                  ReceiptLAN.isLoopback(address) || ReceiptLAN.isPrivate(address) else { throw LocalReceiptError.invalid }
            let local = try LocalDeviceIdentity.load(), peer = try LocalDeviceIdentity.peer(pem,fingerprint:fingerprint)
            let cache = try FileManager.default.url(for:.cachesDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
              .appendingPathComponent("sindre-incoming",isDirectory:true)
            self.generation += 1
            let mine = self.generation
            let host = AppleLocalHTTPS(queue:self.work,address:address,local:local,peer:peer,cache:cache,
              emit:{ [weak self] event in self?.sendEvent("localRequest",event) },
              ended:{ [weak self] in
                guard let self else { return }; self.current = nil
                self.sendEvent("localRequest",["kind":"stopped","id":"listener"])
              })
            self.current = host
            host.listen(port:chosen,timeout:ms) { result in
              switch result {
              case .success(let p) where self.generation == mine: promise.resolve(["port":Int(p),"fingerprint":local.fingerprint] as [String:Any])
              default: promise.reject("E_LOCAL_RECEIVE","指定的前台局域网接口或证书不可用。")
              }
            }
          } catch { promise.reject("E_LOCAL_RECEIVE","指定的前台局域网接口或证书不可用。") }
        }
      }
    }
    AsyncFunction("openSend") { (id:String,address:String,port:Int,pem:String,fp:String,ms:Int,promise:Promise) in
      DispatchQueue.main.async {
        guard UIApplication.shared.applicationState == .active else {promise.reject("E_NOT_ACTIVE","请先回到前台");return}
        self.work.async {
          do{
            guard self.sender == nil,id.range(of:"^[0-9a-f]{32}$",options:.regularExpression) != nil,
                  let port=UInt16(exactly:port) else {throw LocalReceiptError.invalid}
            let receiver=try LocalDeviceIdentity.peer(pem,fingerprint:fp),local=try LocalDeviceIdentity.load()
            let dir=try FileManager.default.url(for:.cachesDirectory,in:.userDomainMask,appropriateFor:nil,create:false)
            let sender=try AppleLocalSend(queue:self.work,address:address,port:port,local:local,peer:receiver,timeout:ms,
              sourceRoot:dir.appendingPathComponent("DocumentPicker",isDirectory:true),progress:{[weak self] n in self?.sendEvent("localProgress",["id":id,"bytes":n] as [String:Any])})
            self.sender=(id,sender)
            sender.ready{ok in if ok{promise.resolve()}else{self.clearSender(id);promise.reject("E_LOCAL_SEND","所选设备或网络不可用。")}}
          }catch{promise.reject("E_LOCAL_SEND","所选设备或网络不可用。")}
        }
      }
    }
    AsyncFunction("prepareSend") { (id:String,offer:String,promise:Promise) in self.work.async {
      guard let (active,s)=self.sender, active==id else {promise.reject("E_LOCAL_SEND","没有此发件任务。");return}
      s.prepare(offer){r in if let r{promise.resolve(r)}else{promise.reject("E_LOCAL_SEND","没有收到有效的准备回复。")}}
    } }
    AsyncFunction("uploadSend") { (id:String,key:String,token:String,uri:String,size:Double,promise:Promise) in self.work.async {
      guard let (active,s)=self.sender,active==id,let n=Int64(exactly:size) else{promise.reject("E_LOCAL_SEND","没有此发件任务。");return}
      s.upload(session:key,token:token,uri:uri,size:n){r in if let r{promise.resolve(r)}else{promise.reject("E_LOCAL_SEND","文件未获对方完整确认。")}}
    } }
    AsyncFunction("closeSend") { (id:String,promise:Promise) in self.work.async {self.clearSender(id);promise.resolve()} }
    Function("allowBody") { (id:String, bytes:Double) in
      guard let n = Int(exactly:bytes), n >= 0 else { return }
      self.work.async { self.current?.authorize(id,length:n) }
    }
    Function("reply") { (id:String, status:Int, body:String) in
      self.work.async { self.current?.reply(id,status:status,json:body) }
    }
    AsyncFunction("stop") { (promise:Promise) in
      self.work.async { self.generation += 1; self.current?.close(); promise.resolve() }
    }
  }
}
