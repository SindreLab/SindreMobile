import Foundation
import CryptoKit
import ExpoModulesCore
import MediaPipeTasksAudio
import MediaPipeTasksText

/** 只读取本模块的模型资源；任务释放时清理官方接口要求的临时模型文件。 */
public final class SindreMediaPipeLanguageModule: Module {
  enum Fault: Error { case unavailable, invalid }
  private final class Handle {
    var text: TextClassifier?
    var embed: TextEmbedder?
    var audio: AudioClassifier?
    let url: URL
    init(kind: String, bytes: Data) throws {
      url = FileManager.default.temporaryDirectory.appendingPathComponent("sindre-lang-" + UUID().uuidString + ".tflite")
      do {
        try bytes.write(to:url,options:[.atomic,.completeFileProtection])
        switch kind {
        case "text": text = try TextClassifier(modelPath:url.path)
        case "textEmbed": embed = try TextEmbedder(modelPath:url.path)
        case "audio":
          let o = AudioClassifierOptions(); o.baseOptions.modelAssetPath=url.path; o.maxResults=5
          audio = try AudioClassifier(options:o)
        default: throw Fault.invalid
        }
      } catch { try? FileManager.default.removeItem(at:url); throw error }
    }
    deinit { audio = nil; text = nil; embed = nil;try? FileManager.default.removeItem(at:url) }
  }
  private let lock=NSLock()
  private var live: [String:Handle]=[:]
  private var destroyed=false
  private func locked<T>(_ work: () throws -> T) rethrows -> T {lock.lock();defer{lock.unlock()};return try work()}
  public func definition() -> ModuleDefinition {
    Name("SindreMediaPipeLanguage")
    Function("supported"){true}
    AsyncFunction("readModel"){(name:String) throws -> Data in
      guard ["yamnet.tflite","bert_classifier.tflite","bert_embedder.tflite"].contains(name) else {throw Fault.invalid}
      let owner=Bundle(for:SindreMediaPipeLanguageModule.self)
      let root=owner.url(forResource:"SindreMobileLanguageModels",withExtension:"bundle") ?? Bundle.main.url(forResource:"SindreMobileLanguageModels",withExtension:"bundle")
      guard let root,let file=Bundle(url:root)?.url(forResource:name,withExtension:nil) else {throw Fault.unavailable}
      return try Data(contentsOf:file,options:.mappedIfSafe)
    }
    AsyncFunction("sha256"){(b:Data) -> String in SHA256.hash(data:b).map{String(format:"%02x",$0)}.joined()}
    AsyncFunction("openTask"){(kind:String,b:Data) throws -> String in try self.locked {
      guard !self.destroyed,!b.isEmpty,b.count<=128*1024*1024 else {throw Fault.invalid}
      let id=UUID().uuidString;self.live[id]=try Handle(kind:kind,bytes:b);return id
    }}
    AsyncFunction("runText"){(id:String,value:String) throws -> [String:Any] in try self.locked {
      guard let h=self.live[id],!value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,value.utf16.count<=32768 else {throw Fault.invalid}
      if let t=h.text {let r=try t.classify(text:value).classificationResult
        return ["timestampMs":r.timestampInMilliseconds,"classifications":r.classifications.map { head -> [String:Any] in
          ["headIndex":head.headIndex,"headName":head.headName ?? "","categories":head.categories.map {c -> [String:Any] in
            ["index":c.index,"score":c.score,"categoryName":c.categoryName ?? "","displayName":c.displayName ?? ""]}]
        }]
      }
      guard let e=h.embed else {throw Fault.invalid}
      return ["embeddings":try e.embed(text:value).embeddingResult.embeddings.map{v -> [String:Any] in
        ["headIndex":v.headIndex,"headName":v.headName ?? "","floatEmbedding":v.floatEmbedding ?? []]
      }]
    }}
    AsyncFunction("runAudio"){(id:String,b:Data,rate:Int) throws -> [[String:Any]] in try self.locked {
      let n=b.count/4
      guard let h=self.live[id]?.audio,n>0,b.count%4==0,b.count<=16*1024*1024,(8000...192000).contains(rate),n<=120*rate else {throw Fault.invalid}
      var samples=[Float](repeating:0,count:n)
      _=samples.withUnsafeMutableBytes{dst in b.copyBytes(to:dst)}
      guard samples.allSatisfy({$0.isFinite && $0 >= -1 && $0 <= 1}) else {throw Fault.invalid}
      let format=AudioDataFormat(channelCount:1,sampleRate:Double(rate))
      // 固定版本 MediaPipeTasksAudio 的 Objective-C 缓冲区长度为 NSUInteger。
      let data=AudioData(format:format,sampleCount:UInt(n))
      let buffer=samples.withUnsafeBufferPointer{p in MPPFloatBuffer(data:p.baseAddress,length:UInt(p.count))}
      try data.load(buffer:buffer,offset:0,length:UInt(n))
      return try h.classify(audioClip:data).classificationResults.map {r -> [String:Any] in
        ["timestampMs":r.timestampInMilliseconds,"classifications":r.classifications.map {head -> [String:Any] in
          ["headIndex":head.headIndex,"headName":head.headName ?? "","categories":head.categories.map {c -> [String:Any] in
            ["index":c.index,"score":c.score,"categoryName":c.categoryName ?? "","displayName":c.displayName ?? ""]}]
        }]
      }
    }}
    AsyncFunction("close"){(id:String) in self.locked{_=self.live.removeValue(forKey:id)}}
    OnDestroy{self.locked{self.destroyed=true;self.live.removeAll()}}
  }
}
