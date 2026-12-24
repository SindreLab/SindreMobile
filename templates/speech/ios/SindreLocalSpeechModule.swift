import AVFAudio
import ExpoModulesCore
import Foundation
import Speech

/** 使用应用已经取得的 PCM；没有麦克风输入，识别必须在设备上完成。 */
public final class SindreLocalSpeechModule: Module {
  private final class Job {
    let id:String
    let result:Promise
    var task:SFSpeechRecognitionTask?
    var recognizer:SFSpeechRecognizer?
    var synth:AVSpeechSynthesizer?
    var output=Data()
    var rate=0
    init(_ id:String,_ result:Promise){self.id=id;self.result=result}
  }
  // All jobs, callbacks and timeouts use the main queue; media bytes are copied before a callback returns.
  private var live:Job?
  private var destroyed=false

  private func voice(_ language:String)->AVSpeechSynthesisVoice? {
    let choices=AVSpeechSynthesisVoice.speechVoices().filter {
      $0.identifier.hasPrefix("com.apple.voice.") || $0.identifier.hasPrefix("com.apple.ttsbundle.")
    }
    let preferred=language.isEmpty ? AVSpeechSynthesisVoice.currentLanguageCode() : language
    return choices.first{$0.language.caseInsensitiveCompare(preferred) == .orderedSame}
      ?? (preferred.contains("-") ? nil : choices.first{$0.language.lowercased().hasPrefix(preferred.lowercased()+"-")})
  }
  private func resolver(_ language:String)->SFSpeechRecognizer? {
    SFSpeechRecognizer(locale:language.isEmpty ? Locale.current : Locale(identifier:language))
  }
  private func access(_ op:String,_ language:String)->String {
    guard !destroyed else{return "unavailable"}
    if op=="synthesize"{return voice(language) == nil ? "unavailable" : "ready"}
    guard op=="recognize",Bundle.main.object(forInfoDictionaryKey:"NSSpeechRecognitionUsageDescription") is String,
          let r=resolver(language),r.supportsOnDeviceRecognition else{return "unavailable"}
    switch SFSpeechRecognizer.authorizationStatus(){
    case .notDetermined:return "permission_required"
    case .denied,.restricted:return "permission_denied"
    case .authorized:return r.isAvailable ? "ready":"unavailable"
    @unknown default:return "unavailable"
    }
  }
  private func failed(_ id:String,_ code:String) {
    guard let j=live,j.id==id else{return}
    live=nil;j.task?.cancel();if j.synth?.isSpeaking==true{j.synth?.stopSpeaking(at:.immediate)}
    j.result.reject(code,"Local speech operation could not complete.")
  }
  private func done(_ id:String,_ value:[String:Any]){
    guard let j=live,j.id==id else{return}
    live=nil;j.result.resolve(value)
  }
  private func begin(_ id:String,_ p:Promise,_ duration:TimeInterval)->Job?{
    guard !destroyed,live==nil else{p.reject("E_BUSY","A local speech operation is already running.");return nil}
    let j=Job(id,p);live=j;DispatchQueue.main.asyncAfter(deadline:.now()+duration){[weak self] in self?.failed(id,"E_TIMEOUT")};return j
  }
  // Convert planar/interleaved output to portable mono float32; never start playback.
  private static func samples(_ b:AVAudioPCMBuffer)->Data?{
    let n=Int(b.frameLength),c=Int(b.format.channelCount);guard n>0,n<=1_048_576,c>0,c<=8 else{return nil}
    var result=[Float](repeating:0,count:n);let inter=b.format.isInterleaved
    for k in 0..<c {
      let dataChannel=inter ? 0 : k,offset=inter ? k : 0,stride=inter ? c : 1
      if let ptr=b.floatChannelData?[dataChannel] {
        for i in 0..<n{result[i]+=ptr[offset+i*stride]/Float(c)}
      }else if let ptr=b.int16ChannelData?[dataChannel] {
        for i in 0..<n{result[i]+=Float(ptr[offset+i*stride])/(32768*Float(c))}
      }else if let ptr=b.int32ChannelData?[dataChannel] {
        for i in 0..<n{result[i]+=Float(ptr[offset+i*stride])/(2147483648*Float(c))}
      }else{return nil}
    }
    guard result.allSatisfy({$0.isFinite}) else{return nil}
    return result.withUnsafeBufferPointer{Data(buffer:$0)}
  }
  public func definition()->ModuleDefinition {
    Name("SindreLocalSpeech")
    Function("requiresMetricsConsent"){false} // No Google SDK is linked by this optional iOS module.
    AsyncFunction("access"){(op:String,language:String,p:Promise) in DispatchQueue.main.async{p.resolve(self.access(op,language))}}
    AsyncFunction("requestAccess"){(p:Promise) in DispatchQueue.main.async{
      guard !self.destroyed,Bundle.main.object(forInfoDictionaryKey:"NSSpeechRecognitionUsageDescription") is String else{p.resolve("unavailable");return}
      SFSpeechRecognizer.requestAuthorization{status in
        switch status{case .authorized:p.resolve("ready");case .notDetermined:p.resolve("permission_required");default:p.resolve("permission_denied")}
      }
    }}
    AsyncFunction("recognize"){(id:String,bytes:Data,rate:Int,lang:String,p:Promise) in DispatchQueue.main.async{
      guard self.access("recognize",lang)=="ready",let r=self.resolver(lang),(8000...48000).contains(rate),
       !bytes.isEmpty,bytes.count%4==0,bytes.count/4<=60*rate,
       let format=AVAudioFormat(standardFormatWithSampleRate:Double(rate),channels:1),
       let audio=AVAudioPCMBuffer(pcmFormat:format,frameCapacity:AVAudioFrameCount(bytes.count/4)),let channel=audio.floatChannelData?[0]
       else{p.reject("E_INPUT","Local recognition is unavailable or audio is invalid.");return}
      let frames=bytes.count/4;audio.frameLength=AVAudioFrameCount(frames)
      _=bytes.copyBytes(to:UnsafeMutableRawBufferPointer(start:channel,count:bytes.count))
      guard UnsafeBufferPointer(start:channel,count:frames).allSatisfy({$0.isFinite && abs($0)<=1}) else{p.reject("E_INPUT","Invalid samples.");return}
      guard let j=self.begin(id,p,90) else{return};j.recognizer=r
      let req=SFSpeechAudioBufferRecognitionRequest();req.requiresOnDeviceRecognition=true;req.shouldReportPartialResults=false
      j.task=r.recognitionTask(with:req){[weak self] result,error in DispatchQueue.main.async{
        guard let self,self.live?.id==id else{return}
        if let result,result.isFinal{let t=result.bestTranscription
          self.done(id,["text":t.formattedString,"segments":t.segments.map{s in ["text":s.substring,"startMs":s.timestamp*1000,"endMs":(s.timestamp+s.duration)*1000] as [String:Any]}])
        }else if error != nil{self.failed(id,"E_RECOGNITION")}
      }}
      req.append(audio);req.endAudio()
    }}
    AsyncFunction("synthesize"){(id:String,text:String,lang:String,p:Promise) in DispatchQueue.main.async{
      guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,text.utf16.count<=2048,let voice=self.voice(lang)
      else{p.reject("E_VOICE","Local voice not installed or invalid text.");return}
      guard let j=self.begin(id,p,180) else{return}
      let synth=AVSpeechSynthesizer(),utterance=AVSpeechUtterance(string:text);utterance.voice=voice;j.synth=synth
      synth.write(utterance){[weak self] buffer in
        guard let b=buffer as? AVAudioPCMBuffer else{DispatchQueue.main.async{self?.failed(id,"E_PCM")};return}
        let end=b.frameLength==0,rate=Int(b.format.sampleRate),data=end ? nil : SindreLocalSpeechModule.samples(b)
        DispatchQueue.main.async{guard let self,let active=self.live,active.id==id else{return}
          if end{guard !active.output.isEmpty else{self.failed(id,"E_EMPTY");return};self.done(id,["pcm":active.output,"sampleRateHz":active.rate]);return}
          guard let data,(8000...192000).contains(rate),(active.rate==0||active.rate==rate),active.output.count+data.count<=32*1024*1024
          else{self.failed(id,"E_PCM");return}
          active.rate=rate;active.output.append(data)
        }
      }
    }}
    AsyncFunction("cancel"){(id:String,p:Promise) in DispatchQueue.main.async{self.failed(id,"E_CANCELLED");p.resolve(nil)}}
    AsyncFunction("release"){(p:Promise) in DispatchQueue.main.async{if let j=self.live{self.failed(j.id,"E_CANCELLED")};p.resolve(nil)}}
    OnDestroy{DispatchQueue.main.async{self.destroyed=true;if let j=self.live{self.failed(j.id,"E_CANCELLED")}}}
  }
}
