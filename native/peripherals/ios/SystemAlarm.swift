import Foundation
import ExpoModulesCore
import UIKit
#if canImport(AlarmKit)
import AlarmKit
import SwiftUI
@available(iOS 26.0, *)
private struct SindreAlarmMetadata: AlarmMetadata {}
#endif

/// 只对本 SDK 实际建成的系统闹钟操作；不查询、取消其他生产者的记录。
@MainActor
enum SindreSystemAlarm {
  private static let ownerKey = "sindremobile.system.alarms.v1"
  private static func owned() -> [String:String] { UserDefaults.standard.dictionary(forKey: ownerKey) as? [String:String] ?? [:] }
  private static func save(_ value: [String:String]) { UserDefaults.standard.set(value, forKey: ownerKey) }
  private static func notSupported(_ p: Promise) { p.reject("ERR_SINDRE_UNSUPPORTED", "AlarmKit is unavailable in this build or on this device") }

  static func schedule(_ payload: [String:Any], _ reply: Promise) {
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) {
      guard UIApplication.shared.applicationState == .active else { reply.reject("ERR_SINDRE_UNAVAILABLE", "Open the app before scheduling"); return }
      guard let purpose=Bundle.main.object(forInfoDictionaryKey:"NSAlarmKitUsageDescription") as? String, !purpose.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { notSupported(reply); return }
      guard let title=payload["title"] as? String, !title.isEmpty, title.count <= 180 else { reply.reject("ERR_SINDRE_INPUT", "Invalid alarm title"); return }
      let plan: Alarm.Schedule
      if let number=payload["timeMs"] as? NSNumber {
        let seconds=number.doubleValue/1000
        guard seconds.isFinite, Date(timeIntervalSince1970: seconds)>Date() else { reply.reject("ERR_SINDRE_INPUT", "Invalid alarm date"); return }
        plan = .fixed(Date(timeIntervalSince1970: seconds))
      } else {
        let table: [Locale.Weekday] = [.sunday,.monday,.tuesday,.wednesday,.thursday,.friday,.saturday]
        guard let h=payload["hour"] as? Int, let m=payload["minute"] as? Int,
              (0...23).contains(h), (0...59).contains(m), let days=payload["weekdays"] as? [Int],
              !days.isEmpty, days.count <= 7, Set(days).count == days.count, days.allSatisfy({(1...7).contains($0)}) else {
          reply.reject("ERR_SINDRE_INPUT","Invalid local repeat time"); return
        }
        plan = .relative(.init(time:.init(hour:h, minute:m),repeats:.weekly(days.map{table[$0-1]})))
      }
      Task { @MainActor in
        do {
          let manager=AlarmManager.shared
          var state=manager.authorizationState
          if state == .notDetermined { state = try await manager.requestAuthorization() }
          guard state == .authorized else { reply.reject("ERR_SINDRE_PERMISSION","Alarm permission not granted"); return }
          let stop=AlarmButton(text:"停止", textColor:.white, systemImageName:"stop.fill")
          let alert=AlarmPresentation.Alert(title:"\(title)", stopButton:stop, secondaryButton:nil, secondaryButtonBehavior:nil)
          let attributes=AlarmAttributes(presentation:AlarmPresentation(alert:alert),metadata:SindreAlarmMetadata(),tintColor:.blue)
          let id=UUID()
          let config=AlarmManager.AlarmConfiguration.alarm(schedule:plan,attributes:attributes)
          _ = try await manager.schedule(id:id,configuration:config)
          var rows=owned(); rows[id.uuidString]=title; save(rows); reply.resolve(id.uuidString)
        } catch { reply.reject("ERR_SINDRE_UNAVAILABLE","System did not schedule the alarm") }
      }
      return
    }
    #endif
    notSupported(reply)
  }
  static func list(_ reply: Promise) {
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) {
      // 不触发权限请求；撤权/读取失败时保留本地索引，不把读取错误当作已取消。
      if AlarmManager.shared.authorizationState == .denied { reply.reject("ERR_SINDRE_PERMISSION","Alarm permission not granted"); return }
      do {
        let visible=Set(try AlarmManager.shared.alarms.map{$0.id.uuidString})
        let filtered=owned().filter{visible.contains($0.key)}
        save(filtered);reply.resolve(filtered.map{["id":$0.key,"title":$0.value]}.sorted{$0["id"]! < $1["id"]!})
      } catch { reply.reject("ERR_SINDRE_UNAVAILABLE","Could not enumerate this app's alarms") }
      return
    }
    #endif
    notSupported(reply)
  }
  static func cancel(_ text: String, _ reply: Promise) {
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) {
      guard let id=UUID(uuidString:text), owned()[id.uuidString] != nil else { reply.resolve(false); return }
      do {
        let exists = try AlarmManager.shared.alarms.contains{$0.id == id}
        if exists { try AlarmManager.shared.cancel(id:id) }
        var records=owned(); records.removeValue(forKey:id.uuidString); save(records); reply.resolve(exists)
      } catch { reply.reject("ERR_SINDRE_UNAVAILABLE","Could not cancel this app's alarm") }
      return
    }
    #endif
    notSupported(reply)
  }
}
