import CryptoKit
import ExpoModulesCore
import Foundation
import ImageIO
import MediaPipeTasksVision
import UIKit

/** An opt-in, local, IMAGE/CPU backend. Expo calls asynchronous methods off the JS thread. */
public final class SindreMediaPipeModule: Module {
  private final class Loaded {
    var task: ImageClassifier?
    let model: URL
    init(_ task: ImageClassifier, _ model: URL) { self.task = task; self.model = model }
    deinit { task = nil; try? FileManager.default.removeItem(at: model) }
  }
  private enum Failure: Error { case missingAsset, invalidInput, unavailable }
  private var tasks: [String: Loaded] = [:]
  private var destroyed = false
  private let lock = NSLock()
  private func synchronized<T>(_ work: () throws -> T) rethrows -> T {
    lock.lock(); defer { lock.unlock() }; return try work()
  }
  private var vision: [String: VisionHandle] = [:]
  private func image(_ data: Data, dimensions: ((Int, Int) -> Void)? = nil) throws -> MPImage {
    guard !data.isEmpty, data.count <= 16 * 1024 * 1024,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let type = CGImageSourceGetType(source), ["public.png", "public.jpeg"].contains(type as String),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let w = properties[kCGImagePropertyPixelWidth] as? NSNumber,
      let h = properties[kCGImagePropertyPixelHeight] as? NSNumber,
      w.doubleValue > 0, h.doubleValue > 0, w.doubleValue * h.doubleValue <= 40_000_000
    else { throw Failure.invalidInput }
    let scale: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: min(2048, max(w.intValue, h.intValue)),
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, scale as CFDictionary)
      else { throw Failure.invalidInput }
    dimensions?(image.width, image.height)
    return try MPImage(uiImage: UIImage(cgImage: image))
  }
  private func model(_ name: String) throws -> Data {
    guard ["efficientnet_lite0_int8.tflite","hand_landmarker.task","gesture_recognizer.task","blaze_face_short_range.tflite","face_landmarker.task","pose_landmarker_lite.task","efficientdet_lite0.tflite","selfie_segmenter_landscape.tflite","mobilenet_v3_small.tflite"].contains(name) else { throw Failure.invalidInput }
    let owner=Bundle(for:SindreMediaPipeModule.self)
    let url=owner.url(forResource:"SindreMediaPipeModels",withExtension:"bundle") ?? Bundle.main.url(forResource:"SindreMediaPipeModels",withExtension:"bundle")
    guard let url, let asset=Bundle(url:url)?.url(forResource:name,withExtension:nil) else {throw Failure.missingAsset}
    return try Data(contentsOf:asset, options:[.mappedIfSafe])
  }
  public func definition() -> ModuleDefinition {
    Name("SindreMediaPipe")
    Function("supported") { true }
    AsyncFunction("readDefaultModel") { () throws -> Data in try self.model("efficientnet_lite0_int8.tflite") }
    AsyncFunction("readNamedModel") { (name: String) throws -> Data in try self.model(name) }
    AsyncFunction("openVision") { (kind: String, data: Data, video: Bool, count: Int, conf: Float) throws -> String in
      try self.synchronized { guard !self.destroyed else {throw Failure.unavailable}; let id=UUID().uuidString
        self.vision[id]=try VisionHandle(kind,data,video,count,conf); return id }
    }
    AsyncFunction("visionFrame") { (id: String, data: Data, ms: Int) throws -> [String: Any] in
      try self.synchronized {
        guard let h=self.vision[id] else {throw Failure.unavailable}
        var size=[String:Int]()
        let input=try self.image(data) {w,h in size=["width":w,"height":h]}
        var result=try h.frame(input,ms); result["imageSize"]=size; return result
      }
    }
    AsyncFunction("sha256") { (data: Data) -> String in
      SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    AsyncFunction("open") { (data: Data, count: Int) throws -> String in
      try self.synchronized {
        guard !self.destroyed, !data.isEmpty, data.count <= 128 * 1024 * 1024, count == -1 || count > 0
        else { throw Failure.invalidInput }
        let id = UUID().uuidString
        // The official Swift SDK accepts a file, not model bytes. Keep it sandboxed and tied to the task lifetime.
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("sindre-ai-" + id + ".tflite")
        do {
          try data.write(to: url, options: [.atomic, .completeFileProtection])
          let options = ImageClassifierOptions()
          options.baseOptions.modelAssetPath = url.path
          options.runningMode = .image
          options.maxResults = count
          self.tasks[id] = Loaded(try ImageClassifier(options: options), url)
          return id
        } catch { try? FileManager.default.removeItem(at: url); throw error }
      }
    }
    AsyncFunction("classify") { (id: String, data: Data) throws -> [[String: Any]] in
      try self.synchronized {
        guard let task = self.tasks[id]?.task else {throw Failure.unavailable}
        let result = try task.classify(image: self.image(data))
        return result.classificationResult.classifications.map { head -> [String: Any] in
          ["headIndex": head.headIndex, "headName": head.headName ?? "", "categories": head.categories.map { cat -> [String: Any] in
            ["index": cat.index, "score": cat.score, "categoryName": cat.categoryName ?? "", "displayName": cat.displayName ?? ""]
          }]
        }
      }
    }
    AsyncFunction("close") { (id: String) in self.synchronized { self.tasks[id] = nil; self.vision[id] = nil } }
    OnDestroy { self.synchronized { self.destroyed = true; self.tasks.removeAll(); self.vision.removeAll() } }
  }
}
