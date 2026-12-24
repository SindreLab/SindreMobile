package app.sindre.localspeech

import com.google.mediapipe.tasks.audio.audiotranscriber.AudioTranscriber
import com.google.mediapipe.tasks.audio.texttospeech.TextToSpeech
import com.google.mediapipe.tasks.audio.texttospeech.TextToSpeechOptions
import com.google.mediapipe.tasks.core.BaseOptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/** 官方模型只从签入 APK 的白名单资源读取。不会启动麦克风、外部识别服务或联网。 */
class SindreLocalSpeechModule : Module() {
  private val app get() = requireNotNull(appContext.reactContext).applicationContext
  private val modelLock = Any()
  private val originals = mutableMapOf<String,File>()
  private val guard = Any()
  private val active = mutableMapOf<String,AtomicBoolean>()
  private var disposed=false

  private fun manifest(kind:String) = if(kind!="recognize"&&kind!="synthesize") null else try {
    app.assets.open("sindre_speech/speech.json").bufferedReader().use { JSONObject(it.readText()).optJSONObject(kind) }
  } catch(_:java.io.FileNotFoundException){null}

  // Android SDK requests a real file (an in-memory ByteBuffer is rejected by AudioTranscriber).
  private fun model(kind:String):File = synchronized(modelLock) {
    originals[kind]?.takeIf{it.isFile}?.let{return@synchronized it}
    val meta=requireNotNull(manifest(kind));val name=meta.getString("file");val sha=meta.getString("sha256");val size=meta.getLong("size")
    require(name.matches(Regex(kind+"\\.[a-zA-Z0-9]{1,12}"))&&sha.matches(Regex("[a-f0-9]{64}"))&&size in 1L..2_000_000_000L)
    val d=File(app.noBackupFilesDir,"sindre-speech");check(d.isDirectory||d.mkdirs());val result=File(d,sha+"-"+name)
    fun hashed(f:File):String {val md=MessageDigest.getInstance("SHA-256");f.inputStream().buffered().use{input->
      val b=ByteArray(64*1024);var n=input.read(b);while(n>=0){if(n>0)md.update(b,0,n);n=input.read(b)}}
      return md.digest().joinToString(""){"%02x".format(it)}
    }
    if(!result.isFile||result.length()!=size||hashed(result)!=sha){
      val tmp=File.createTempFile("import-",".tmp",d)
      try{
        app.assets.open("sindre_speech/"+name).use{input->tmp.outputStream().use{out->input.copyTo(out)}}
        check(tmp.length()==size&&hashed(tmp)==sha)
        // Same filesystem: atomic publication; do not delete unrelated cached models.
        android.system.Os.rename(tmp.absolutePath,result.absolutePath)
      }finally{tmp.delete()}
    }
    originals[kind]=result;result
  }
  private fun <T> request(id:String,work:(AtomicBoolean)->T):T {
    val cancelled=AtomicBoolean(false)
    synchronized(guard){check(!disposed&&active.isEmpty());active[id]=cancelled}
    try{val out=work(cancelled);check(!cancelled.get());return out}
    finally{synchronized(guard){active.remove(id)}}
  }
  private fun release(destroy:Boolean=false){synchronized(guard){if(destroy)disposed=true;active.values.forEach{it.set(true)}}}
  override fun definition()=ModuleDefinition{
    Name("SindreLocalSpeech")
    Function("requiresMetricsConsent"){true}
    AsyncFunction("access"){k:String,_:String->if(manifest(k)==null)"unavailable" else "ready"}
    // No device permission is requested: audio is caller-provided, and consent is supplied in JS.
    AsyncFunction("requestAccess"){if(manifest("recognize")==null)"unavailable" else "ready"}
    AsyncFunction("recognize"){id:String,b:ByteArray,rate:Int,language:String->request(id){cancelled->
      require(rate in 8000..48000&&b.isNotEmpty()&&b.size%4==0&&b.size/4<=60*rate&&language.length<=40)
      val floats=FloatArray(b.size/4);ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(floats)
      require(floats.all{it.isFinite()&&it in -1f..1f})
      val base=BaseOptions.builder().setModelAssetPath(model("recognize").absolutePath).build()
      val opts=AudioTranscriber.AudioTranscriberOptions.builder().setBaseOptions(base).setSampleRateHz(rate)
      if(language.isNotBlank())opts.setLanguage(language)
      check(!cancelled.get())
      val t=AudioTranscriber.createFromOptions(app,opts.build())
      try{
        val r=t.transcribe(floats,true);mapOf("text" to r.getText(),"segments" to r.segments().map{
          mapOf("text" to it.transcript(),"startMs" to it.fromTimestampMs().toDouble(),"endMs" to it.toTimestampMs().toDouble())})
      }finally{t.close()}
    }}
    AsyncFunction("synthesize"){id:String,text:String,language:String->request(id){cancelled->
      require(text.isNotBlank()&&text.length<=2048&&language.length<=40)
      val base=BaseOptions.builder().setModelAssetPath(model("synthesize").absolutePath).build()
      check(!cancelled.get())
      val t=TextToSpeech.create(TextToSpeechOptions(baseOptions=base,defaultLocale=language.ifBlank{null}))
      try{val r=t.synthesize(text)
        check(r.samples.isNotEmpty()&&r.samples.size<=8*1024*1024&&r.samples.all{it.isFinite()})
        val bytes=ByteBuffer.allocate(r.samples.size*4).order(ByteOrder.LITTLE_ENDIAN);bytes.asFloatBuffer().put(r.samples)
        mapOf("pcm" to bytes.array(),"sampleRateHz" to r.sampleRateHz)
      }finally{t.close()}
    }}
    AsyncFunction("cancel"){id:String->synchronized(guard){active[id]?.set(true)};Unit}
    AsyncFunction("release"){release()}
    OnDestroy{release(true)}
  }
}
