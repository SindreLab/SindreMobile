import ExpoModulesCore
import Foundation
import Network
import UIKit

/// 同 Android 的事件/授权接口；所有网络和文件状态共用一条串行队列，退后台立即停止。
public final class SindreLocalHttpsModule: Module {
  private let work = DispatchQueue(label:"dev.sindremobile.local-receipt",qos:.utility)
  private var current: AppleLocalHTTPS?
  private var generation = 0

  public func definition() -> ModuleDefinition {
    Name("SindreLocalHttps")
    Events("localRequest")
    // TN3179: 单纯接受传入 TCP 不要求额外系统弹窗。Bonjour 浏览使用独立权限与文案。
    Function("needsLocalPermission") { false }
    AsyncFunction("getLocalAddress") { (promise:Promise) in
      self.work.async { ReceiptLAN.pathOnce(on:self.work) { path in promise.resolve(path.flatMap(ReceiptLAN.preferred)) } }
    }
    AsyncFunction("getIdentity") { () throws -> [String:String] in try LocalDeviceIdentity.load().publicInfo }
    OnAppEntersBackground { self.work.async { self.generation += 1; self.current?.close() } }
    OnDestroy { self.work.async { self.generation += 1; self.current?.close() } }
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
