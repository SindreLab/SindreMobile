package app.sindre.mediapipe

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.os.Build
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.imageclassifier.ImageClassifier
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.UUID
import kotlin.math.roundToInt

/** IMAGE / CPU only. Never opens a camera, file URI or network socket itself. */
class SindreMediaPipeModule : Module() {
  private data class Loaded(val task: ImageClassifier, val buffer: ByteBuffer)
  private val tasks = mutableMapOf<String, Loaded>()
  private val lock = Any()
  private val context get() = requireNotNull(appContext.reactContext) { "No current Expo context" }
  private var destroyed = false

  override fun definition() = ModuleDefinition {
    Name("SindreMediaPipe")
    Function("supported") { Build.VERSION.SDK_INT >= 28 }
    AsyncFunction("readDefaultModel") {
      context.assets.open("efficientnet_lite0_int8.tflite").use { it.readBytes() }
    }
    AsyncFunction("sha256") { bytes: ByteArray ->
      MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }
    AsyncFunction("open") { bytes: ByteArray, maxResults: Int ->
      require(bytes.isNotEmpty() && bytes.size <= 128 * 1024 * 1024 && (maxResults == -1 || maxResults > 0))
      synchronized(lock) {
        check(!destroyed)
        val buffer = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
        buffer.put(bytes)
        buffer.rewind()
        val options = ImageClassifier.ImageClassifierOptions.builder()
          .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(buffer).build())
          .setRunningMode(RunningMode.IMAGE).setMaxResults(maxResults).build()
        val loaded = Loaded(ImageClassifier.createFromOptions(context, options), buffer)
        UUID.randomUUID().toString().also { tasks[it] = loaded }
      }
    }
    AsyncFunction("classify") { handle: String, bytes: ByteArray ->
      require(Build.VERSION.SDK_INT >= 28 && bytes.isNotEmpty() && bytes.size <= 16 * 1024 * 1024)
      synchronized(lock) {
        val classifier = requireNotNull(tasks[handle]).task
        val image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
          require(info.mimeType == "image/jpeg" || info.mimeType == "image/png")
          val w = info.size.width; val h = info.size.height
          require(w > 0 && h > 0 && w.toLong() * h <= 40_000_000L)
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          val scale = 2048.0 / maxOf(w, h)
          if (scale < 1) decoder.setTargetSize(maxOf(1, (w * scale).roundToInt()), maxOf(1, (h * scale).roundToInt()))
        }
        try {
          val rgba = if (image.config == Bitmap.Config.ARGB_8888) image else image.copy(Bitmap.Config.ARGB_8888, false)
          try {
            val input = BitmapImageBuilder(rgba).build()
            try {
              classifier.classify(input).classificationResult().classifications().map { head ->
                mapOf("headIndex" to head.headIndex(), "headName" to head.headName().orElse(""),
                  "categories" to head.categories().map { cat -> mapOf(
                    "index" to cat.index(), "score" to cat.score(), "categoryName" to cat.categoryName(), "displayName" to cat.displayName()
                  ) })
              }
            } finally { input.close() }
          } finally { if (rgba !== image && !rgba.isRecycled) rgba.recycle() }
        } finally { if (!image.isRecycled) image.recycle() }
      }
    }
    AsyncFunction("close") { handle: String -> synchronized(lock) { tasks.remove(handle)?.task?.close(); Unit } }
    OnDestroy { synchronized(lock) { destroyed = true; tasks.values.forEach { it.task.close() }; tasks.clear() } }
  }
}
