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

/** Opt-in CPU tasks. Never opens a camera, file URI or network socket itself. */
class SindreMediaPipeModule : Module() {
  private data class Loaded(val task: ImageClassifier, val buffer: ByteBuffer)
  private val tasks = mutableMapOf<String, Loaded>()
  private val lock = Any()
  private val context get() = requireNotNull(appContext.reactContext) { "No current Expo context" }
  private var destroyed = false

  private val vision = mutableMapOf<String, VisionHandle>()
  private fun <T> useImage(bytes: ByteArray, read: (com.google.mediapipe.framework.image.MPImage) -> T): T {
    require(Build.VERSION.SDK_INT >= 28 && bytes.isNotEmpty() && bytes.size <= 16 * 1024 * 1024)
    val image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
      require(info.mimeType == "image/jpeg" || info.mimeType == "image/png")
      val w = info.size.width; val h = info.size.height
      require(w > 0 && h > 0 && w.toLong() * h <= 40_000_000L)
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
      val scale = 2048.0 / maxOf(w, h)
      if (scale < 1) decoder.setTargetSize(maxOf(1, (w * scale).roundToInt()), maxOf(1, (h * scale).roundToInt()))
    }
    return try {
      val rgba = if (image.config == Bitmap.Config.ARGB_8888) image else image.copy(Bitmap.Config.ARGB_8888, false)
      try {
        val input = BitmapImageBuilder(rgba).build()
        try {
          read(input)
        } finally { input.close() }
      } finally { if (rgba !== image && !rgba.isRecycled) rgba.recycle() }
    } finally { if (!image.isRecycled) image.recycle() }
  }

  override fun definition() = ModuleDefinition {
    Name("SindreMediaPipe")
    Function("supported") { Build.VERSION.SDK_INT >= 28 }
    AsyncFunction("readDefaultModel") {
      context.assets.open("efficientnet_lite0_int8.tflite").use { it.readBytes() }
    }
    AsyncFunction("readNamedModel") { name: String ->
      require(name in setOf("hand_landmarker.task","gesture_recognizer.task","blaze_face_short_range.tflite","face_landmarker.task","pose_landmarker_lite.task","efficientdet_lite0.tflite","selfie_segmenter_landscape.tflite","mobilenet_v3_small.tflite"))
      context.assets.open(name).use { it.readBytes() }
    }
    AsyncFunction("openVision") { kind: String, bytes: ByteArray, video: Boolean, count: Int, conf: Float ->
      synchronized(lock) { check(!destroyed); val h=VisionHandle.open(context,kind,bytes,video,count,conf); UUID.randomUUID().toString().also { vision[it]=h } }
    }
    AsyncFunction("visionFrame") { id: String, bytes: ByteArray, ms: Double ->
      require(ms.isFinite() && ms == ms.toLong().toDouble())
      synchronized(lock) { val handle=requireNotNull(vision[id]); useImage(bytes) { input -> handle.frame(input,ms.toLong()) + ("imageSize" to mapOf("width" to input.width, "height" to input.height)) } }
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
        useImage(bytes) { input ->
          classifier.classify(input).classificationResult().classifications().map { head ->
            mapOf("headIndex" to head.headIndex(), "headName" to head.headName().orElse(""),
              "categories" to head.categories().map { cat -> mapOf(
                "index" to cat.index(), "score" to cat.score(), "categoryName" to cat.categoryName(), "displayName" to cat.displayName()
              ) })
          }
        }
      }
    }
    AsyncFunction("close") { handle: String -> synchronized(lock) { tasks.remove(handle)?.task?.close(); vision.remove(handle)?.close(); Unit } }
    OnDestroy { synchronized(lock) { destroyed = true; tasks.values.forEach { it.task.close() }; tasks.clear(); vision.values.forEach { it.close() }; vision.clear() } }
  }
}
