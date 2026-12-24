package app.sindre.medialanguage

import android.os.Build
import com.google.mediapipe.tasks.audio.audioclassifier.AudioClassifier
import com.google.mediapipe.tasks.components.containers.AudioData
import com.google.mediapipe.tasks.components.containers.ClassificationResult
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.text.textclassifier.TextClassifier
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.UUID

/** 本地文件只存放预置模型；不获取录音权限，不记录输入。 */
class SindreMediaPipeLanguageModule : Module() {
  private class Loaded(val model:ByteBuffer, val text:TextClassifier?=null, val embed:TextEmbedder?=null, val audio:AudioClassifier?=null) {
    fun close(){text?.close();embed?.close();audio?.close()}
  }
  private fun classes(r:ClassificationResult):Map<String,Any> = mapOf(
    "timestampMs" to r.timestampMs().orElse(0L).toDouble(),
    "classifications" to r.classifications().map { head -> mapOf("headIndex" to head.headIndex(),"headName" to head.headName().orElse(""),
      "categories" to head.categories().map { c -> mapOf("index" to c.index(),"score" to c.score(),"categoryName" to c.categoryName(),"displayName" to c.displayName()) }) })
  private val lock=Any()
  private val tasks=mutableMapOf<String,Loaded>()
  private var destroyed=false
  private val context get()=requireNotNull(appContext.reactContext)
  override fun definition()=ModuleDefinition {
    Name("SindreMediaPipeLanguage")
    Function("supported"){Build.VERSION.SDK_INT>=28}
    AsyncFunction("readModel"){name:String ->
      require(name in setOf("yamnet.tflite","bert_classifier.tflite","bert_embedder.tflite"));context.assets.open(name).use{it.readBytes()}
    }
    AsyncFunction("sha256"){bytes:ByteArray -> MessageDigest.getInstance("SHA-256").digest(bytes).joinToString(""){"%02x".format(it)} }
    AsyncFunction("openTask"){kind:String,bytes:ByteArray ->
      require(bytes.isNotEmpty()&&bytes.size<=128*1024*1024)
      synchronized(lock){
        check(!destroyed);val buf=ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder());buf.put(bytes);buf.rewind()
        val base=BaseOptions.builder().setModelAssetBuffer(buf).build()
        val h=when(kind){
          "text"->Loaded(buf,text=TextClassifier.createFromOptions(context,TextClassifier.TextClassifierOptions.builder().setBaseOptions(base).build()))
          "textEmbed"->Loaded(buf,embed=TextEmbedder.createFromOptions(context,TextEmbedder.TextEmbedderOptions.builder().setBaseOptions(base).build()))
          "audio"->Loaded(buf,audio=AudioClassifier.createFromOptions(context,AudioClassifier.AudioClassifierOptions.builder().setBaseOptions(base).setMaxResults(5).build()))
          else->throw IllegalArgumentException("Unsupported task")
        }
        UUID.randomUUID().toString().also{tasks[it]=h}
      }
    }
    AsyncFunction("runText"){id:String,text:String ->
      require(text.isNotBlank()&&text.length<=32768)
      synchronized(lock){
        val h=requireNotNull(tasks[id])
        if(h.text!=null)classes(h.text.classify(text).classificationResult())
        else mapOf("embeddings" to requireNotNull(h.embed).embed(text).embeddingResult().embeddings().map { e ->
          mapOf("headIndex" to e.headIndex(),"headName" to e.headName().orElse(""),"floatEmbedding" to e.floatEmbedding().toList()) })
      }
    }
    AsyncFunction("runAudio"){id:String,buf:ByteArray,rate:Int ->
      require(buf.isNotEmpty()&&buf.size%4==0&&buf.size<=16*1024*1024&&rate in 8000..192000&&buf.size/4 <= 120*rate)
      synchronized(lock){
        val h=requireNotNull(tasks[id]?.audio);val samples=FloatArray(buf.size/4)
        ByteBuffer.wrap(buf).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(samples)
        require(samples.all{it.isFinite()&&it>=-1f&&it<=1f})
        val format=AudioData.AudioDataFormat.builder().setNumOfChannels(1).setSampleRate(rate.toFloat()).build()
        val data=AudioData.create(format,samples.size);data.load(samples)
        h.classify(data).classificationResults().map{classes(it)}
      }
    }
    AsyncFunction("close"){id:String -> synchronized(lock){tasks.remove(id)?.close();Unit} }
    OnDestroy{synchronized(lock){destroyed=true;tasks.values.forEach{it.close()};tasks.clear()}}
  }
}
