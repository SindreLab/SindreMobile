import AVFoundation
import ExpoModulesCore
import UIKit

public final class MobilePeripheralsModule: Module {
  private var device: AVCaptureDevice?
  private var pending: Promise?
  private var sequence = 0
  private var proximityObserver: NSObjectProtocol?
  private var ownsProximity = false

  public func definition() -> ModuleDefinition {
    Name("SindreMobilePeripherals")
    Events("onSindreProximity")
    AsyncFunction("scheduleAlarm") { (input: [String: Any], reply: Promise) in
      Task { @MainActor in SindreSystemAlarm.schedule(input, reply) }
    }
    AsyncFunction("listAlarms") { (reply: Promise) in
      Task { @MainActor in SindreSystemAlarm.list(reply) }
    }
    AsyncFunction("cancelAlarm") { (id: String, reply: Promise) in
      Task { @MainActor in SindreSystemAlarm.cancel(id, reply) }
    }
    AsyncFunction("startProximity") { (reply: Promise) in
      DispatchQueue.main.async { self.startProximity(reply) }
    }
    AsyncFunction("stopProximity") { (reply: Promise) in
      DispatchQueue.main.async { self.stopProximity(); reply.resolve(nil) }
    }
    AsyncFunction("setTorch") { (on: Bool, reply: Promise) in
      DispatchQueue.main.async { self.request(on, reply) }
    }
    OnAppEntersBackground { DispatchQueue.main.async { self.stopProximity(); self.stop() } }
    OnDestroy { DispatchQueue.main.async { self.stopProximity(); self.stop() } }
  }

  private func startProximity(_ p: Promise) {
    guard UIApplication.shared.applicationState == .active, proximityObserver == nil else {
      p.reject("ERR_SINDRE_UNAVAILABLE","Proximity is busy or app is inactive"); return
    }
    let phone = UIDevice.current
    ownsProximity = !phone.isProximityMonitoringEnabled
    if ownsProximity { phone.isProximityMonitoringEnabled = true }
    guard phone.isProximityMonitoringEnabled else { ownsProximity = false; p.resolve(false); return }
    proximityObserver = NotificationCenter.default.addObserver(
      forName: UIDevice.proximityStateDidChangeNotification, object: phone, queue: .main
    ) { [weak self] _ in
      guard let owner = self, owner.proximityObserver != nil, phone.isProximityMonitoringEnabled else { return }
      owner.sendEvent("onSindreProximity", ["near": phone.proximityState])
    }
    sendEvent("onSindreProximity", ["near": phone.proximityState]); p.resolve(true)
  }
  private func stopProximity() {
    if let observer = proximityObserver { NotificationCenter.default.removeObserver(observer) }
    proximityObserver = nil
    if ownsProximity { UIDevice.current.isProximityMonitoringEnabled = false; ownsProximity = false }
  }
  private func change(_ d: AVCaptureDevice, to mode: AVCaptureDevice.TorchMode) throws {
    try d.lockForConfiguration()
    defer { d.unlockForConfiguration() }
    d.torchMode = mode
  }
  private func stop() {
    sequence += 1
    pending?.reject("ERR_SINDRE_CANCELLED","Torch released"); pending = nil
    if let d = device { try? change(d,to:.off) }
    device = nil
  }
  private func request(_ on: Bool, _ p: Promise) {
    guard on else {
      guard let d = device else { stop(); p.resolve(true); return }
      sequence += 1
      pending?.reject("ERR_SINDRE_CANCELLED","Torch released"); pending = p
      do { try change(d,to:.off); verify(d,false,sequence,30) }
      catch { pending=nil; p.reject("ERR_SINDRE_UNAVAILABLE","Torch unavailable") }
      return
    }
    guard pending == nil && device == nil && UIApplication.shared.applicationState == .active else {
      p.reject("ERR_SINDRE_UNAVAILABLE","Torch is busy or app is inactive"); return
    }
    guard let description = Bundle.main.object(forInfoDictionaryKey:"NSCameraUsageDescription") as? String, !description.isEmpty else {
      p.reject("ERR_SINDRE_UNSUPPORTED","Camera usage description is not configured"); return
    }
    guard let d = AVCaptureDevice.default(.builtInWideAngleCamera, for:.video, position:.back), d.hasTorch && d.isTorchModeSupported(.on) else {
      p.reject("ERR_SINDRE_UNSUPPORTED","No rear torch"); return
    }
    sequence += 1
    let generation = sequence
    pending = p
    let enable: (Bool) -> Void = { allowed in
      DispatchQueue.main.async {
        guard self.sequence == generation else { return }
        guard allowed else { self.pending=nil; p.reject("ERR_SINDRE_PERMISSION","Camera access denied"); return }
        guard UIApplication.shared.applicationState == .active && d.isTorchAvailable && !d.isTorchActive else {
          self.pending=nil; p.reject("ERR_SINDRE_UNAVAILABLE","Torch is busy or app is inactive"); return
        }
        do {
          try self.change(d,to:.on); self.device=d; self.verify(d,true,generation,30)
        } catch { self.pending=nil; p.reject("ERR_SINDRE_UNAVAILABLE","Torch unavailable") }
      }
    }
    switch AVCaptureDevice.authorizationStatus(for:.video) {
    case .authorized: enable(true)
    case .notDetermined: AVCaptureDevice.requestAccess(for:.video) { ok in enable(ok) }
    default: enable(false)
    }
  }
  private func verify(_ d: AVCaptureDevice, _ on: Bool, _ epoch: Int, _ tries: Int) {
    guard epoch == sequence, let p=pending else { return }
    if d.isTorchActive == on {
      pending=nil
      if !on {device=nil}
      p.resolve(true); return
    }
    if tries == 0 {
      pending=nil
      if on {try? change(d,to:.off);device=nil}
      p.reject("ERR_SINDRE_UNAVAILABLE","Torch did not reach the requested state"); return
    }
    DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { self.verify(d,on,epoch,tries-1) }
  }
}
