import Foundation
import MediaPipeTasksVision

private func norm(_ sets: [[NormalizedLandmark]]) -> [[[String: Float]]] { sets.map { group in group.map { p in
  var point = ["x": p.x, "y": p.y, "z": p.z]; if let v = p.visibility { point["visibility"] = v.floatValue }; return point
} } }
private func world(_ sets: [[Landmark]]) -> [[[String: Float]]] { sets.map { $0.map { ["x": $0.x, "y": $0.y, "z": $0.z] } } }
private func category(_ c: ResultCategory) -> [String: Any] { ["index": c.index, "score": c.score, "categoryName": c.categoryName ?? "", "displayName": c.displayName ?? ""] }
private func detection(_ d: Detection) -> [String: Any] { let b=d.boundingBox
  return ["categories": d.categories.map(category), "boundingBox": ["originX": b.origin.x, "originY": b.origin.y, "width": b.width, "height": b.height],
          "keypoints": (d.keypoints ?? []).map { ["x": $0.location.x, "y": $0.location.y] }]
}
private enum NativeVisionFailure: Error { case invalid }
private func mask(_ m: Mask?) throws -> [String: Any] {
  guard let m, m.width > 0, m.height > 0, m.width <= 4194304/m.height else { throw NativeVisionFailure.invalid }
  return ["width": m.width, "height": m.height, "categories": Data(bytes: m.uint8Data, count: m.width*m.height)]
}

internal final class VisionHandle {
  private var run: ((MPImage, Int) throws -> [String: Any])?
  private let file: URL, video: Bool
  private var last = -1
  init(_ key: String, _ data: Data, _ video: Bool, _ count: Int, _ conf: Float) throws {
    guard !data.isEmpty, data.count <= 128*1024*1024, (1...16).contains(count), (0...1).contains(conf) else {throw NativeVisionFailure.invalid}
    self.video=video
    file=FileManager.default.temporaryDirectory.appendingPathComponent("sindre-vision-"+UUID().uuidString+".model")
    do {
      try data.write(to: file, options: [.atomic,.completeFileProtection])
      let path=file.path
      switch key {
      case "hand":
        let o = HandLandmarkerOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.numHands = count; o.minHandDetectionConfidence = conf
        let task = try HandLandmarker(options: o)
        run = { image, ms in
          let r = try (video ? task.detect(videoFrame: image, timestampInMilliseconds: ms) : task.detect(image: image))
          return ["landmarks": norm(r.landmarks), "worldLandmarks": world(r.worldLandmarks), "handedness": r.handedness.map { $0.map(category) }]
        }
      case "gesture":
        let o = GestureRecognizerOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.numHands = count; o.minHandDetectionConfidence = conf
        let task = try GestureRecognizer(options: o)
        run = { image, ms in
          let r = try (video ? task.recognize(videoFrame: image, timestampInMilliseconds: ms) : task.recognize(image: image))
          return ["landmarks": norm(r.landmarks), "worldLandmarks": world(r.worldLandmarks), "handedness": r.handedness.map { $0.map(category) }, "gestures": r.gestures.map { $0.map(category) }]
        }
      case "face":
        let o = FaceDetectorOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.minDetectionConfidence = conf
        let task = try FaceDetector(options: o)
        run = { image, ms in
          let r = try (video ? task.detect(videoFrame: image, timestampInMilliseconds: ms) : task.detect(image: image))
          return ["detections": r.detections.map(detection)]
        }
      case "faceLandmarks":
        let o = FaceLandmarkerOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.minFaceDetectionConfidence = conf
        let task = try FaceLandmarker(options: o)
        run = { image, ms in
          let r = try (video ? task.detect(videoFrame: image, timestampInMilliseconds: ms) : task.detect(image: image))
          return ["faceLandmarks": norm(r.faceLandmarks)]
        }
      case "pose":
        let o = PoseLandmarkerOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.minPoseDetectionConfidence = conf; o.shouldOutputSegmentationMasks = false
        let task = try PoseLandmarker(options: o)
        run = { image, ms in
          let r = try (video ? task.detect(videoFrame: image, timestampInMilliseconds: ms) : task.detect(image: image))
          return ["landmarks": norm(r.landmarks), "worldLandmarks": world(r.worldLandmarks)]
        }
      case "object":
        let o = ObjectDetectorOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.scoreThreshold = conf
        let task = try ObjectDetector(options: o)
        run = { image, ms in
          let r = try (video ? task.detect(videoFrame: image, timestampInMilliseconds: ms) : task.detect(image: image))
          return ["detections": r.detections.map(detection)]
        }
      case "segment":
        let o = ImageSegmenterOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        o.shouldOutputCategoryMask = true; o.shouldOutputConfidenceMasks = false
        let task = try ImageSegmenter(options: o)
        run = { image, ms in
          let r = try (video ? task.segment(videoFrame: image, timestampInMilliseconds: ms) : task.segment(image: image))
          return try mask(r.categoryMask)
        }
      case "embed":
        let o = ImageEmbedderOptions(); o.baseOptions.modelAssetPath = path; o.runningMode = video ? .video : .image
        
        let task = try ImageEmbedder(options: o)
        run = { image, ms in
          let r = try (video ? task.embed(videoFrame: image, timestampInMilliseconds: ms) : task.embed(image: image))
          return ["embeddings": r.embeddingResult.embeddings.map { ["headIndex": $0.headIndex, "headName": $0.headName ?? "", "floatEmbedding": $0.floatEmbedding ?? []] }]
        }
      default: throw NativeVisionFailure.invalid
      }
    } catch { try? FileManager.default.removeItem(at: file); throw error }
  }
  func frame(_ image: MPImage, _ time: Int) throws -> [String: Any] {
    guard let run, (video ? (time >= 0 && time > last) : time == -1) else {throw NativeVisionFailure.invalid}
    if video {last=time}
    return try run(image,time)
  }
  deinit {run=nil; try? FileManager.default.removeItem(at: file)}
}
