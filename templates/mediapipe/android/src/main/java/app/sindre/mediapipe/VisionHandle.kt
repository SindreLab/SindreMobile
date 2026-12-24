package app.sindre.mediapipe

import android.content.Context
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.framework.image.ByteBufferExtractor
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark
import com.google.mediapipe.tasks.components.containers.Landmark
import com.google.mediapipe.tasks.components.containers.Category
import com.google.mediapipe.tasks.components.containers.Detection
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import com.google.mediapipe.tasks.vision.gesturerecognizer.GestureRecognizer
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import com.google.mediapipe.tasks.vision.imagesegmenter.ImageSegmenter
import com.google.mediapipe.tasks.vision.imageembedder.ImageEmbedder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.io.Closeable

private fun norm(groups: List<List<NormalizedLandmark>>) = groups.map { g -> g.map { p -> mapOf("x" to p.x(), "y" to p.y(), "z" to p.z(), "visibility" to p.visibility().orElse(0f)) } }
private fun world(groups: List<List<Landmark>>) = groups.map { g -> g.map { p -> mapOf("x" to p.x(), "y" to p.y(), "z" to p.z()) } }
private fun cat(c: Category) = mapOf("index" to c.index(), "score" to c.score(), "categoryName" to c.categoryName(), "displayName" to c.displayName())
private fun det(d: Detection): Map<String,Any> {
  val b = d.boundingBox()
  return mapOf("categories" to d.categories().map(::cat), "boundingBox" to mapOf("originX" to b.left, "originY" to b.top, "width" to b.width(), "height" to b.height()),
    "keypoints" to d.keypoints().orElse(emptyList()).map { mapOf("x" to it.x(), "y" to it.y()) })
}

// A handle owns one official task, a strong reference to the model, and one VIDEO clock.
internal class VisionHandle(private val model: ByteBuffer, private val release: () -> Unit,
                          private val video: Boolean, private val process: (MPImage, Long) -> Map<String,Any>) : Closeable {
  private var last = -1L
  fun frame(image: MPImage, timestamp: Long): Map<String,Any> {
    require(if (video) timestamp >= 0 && timestamp > last else timestamp == -1L)
    if (video) last = timestamp
    return process(image,timestamp)
  }
  override fun close() = release()
  companion object {
    fun open(context: Context, key: String, data: ByteArray, video: Boolean, count: Int, conf: Float): VisionHandle {
      require(data.isNotEmpty() && data.size <= 128 * 1024 * 1024 && count in 1..16 && conf in 0f..1f)
      val buffer = ByteBuffer.allocateDirect(data.size).order(ByteOrder.nativeOrder())
      buffer.put(data); buffer.rewind()
      val base = BaseOptions.builder().setModelAssetBuffer(buffer).build()
      val mode = if (video) RunningMode.VIDEO else RunningMode.IMAGE
      return when (key) {
        "hand" -> {
          val opts = HandLandmarker.HandLandmarkerOptions.builder().setBaseOptions(base).setRunningMode(mode).setNumHands(count).setMinHandDetectionConfidence(conf).build()
          val task = HandLandmarker.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.detectForVideo(image,ms) else task.detect(image)
            mapOf("landmarks" to norm(r.landmarks()), "worldLandmarks" to world(r.worldLandmarks()), "handedness" to r.handedness().map { g -> g.map(::cat) })
          }
        }
        "gesture" -> {
          val opts = GestureRecognizer.GestureRecognizerOptions.builder().setBaseOptions(base).setRunningMode(mode).setNumHands(count).setMinHandDetectionConfidence(conf).build()
          val task = GestureRecognizer.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.recognizeForVideo(image,ms) else task.recognize(image)
            mapOf("landmarks" to norm(r.landmarks()), "worldLandmarks" to world(r.worldLandmarks()), "handedness" to r.handedness().map { g -> g.map(::cat) }, "gestures" to r.gestures().map { g -> g.map(::cat) })
          }
        }
        "face" -> {
          val opts = FaceDetector.FaceDetectorOptions.builder().setBaseOptions(base).setRunningMode(mode).setMinDetectionConfidence(conf).build()
          val task = FaceDetector.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.detectForVideo(image,ms) else task.detect(image)
            mapOf("detections" to r.detections().map(::det))
          }
        }
        "faceLandmarks" -> {
          val opts = FaceLandmarker.FaceLandmarkerOptions.builder().setBaseOptions(base).setRunningMode(mode).setMinFaceDetectionConfidence(conf).build()
          val task = FaceLandmarker.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.detectForVideo(image,ms) else task.detect(image)
            mapOf("faceLandmarks" to norm(r.faceLandmarks()))
          }
        }
        "pose" -> {
          val opts = PoseLandmarker.PoseLandmarkerOptions.builder().setBaseOptions(base).setRunningMode(mode).setMinPoseDetectionConfidence(conf).setOutputSegmentationMasks(false).build()
          val task = PoseLandmarker.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.detectForVideo(image,ms) else task.detect(image)
            mapOf("landmarks" to norm(r.landmarks()), "worldLandmarks" to world(r.worldLandmarks()))
          }
        }
        "object" -> {
          val opts = ObjectDetector.ObjectDetectorOptions.builder().setBaseOptions(base).setRunningMode(mode).setScoreThreshold(conf).build()
          val task = ObjectDetector.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.detectForVideo(image,ms) else task.detect(image)
            mapOf("detections" to r.detections().map(::det))
          }
        }
        "segment" -> {
          val opts = ImageSegmenter.ImageSegmenterOptions.builder().setBaseOptions(base).setRunningMode(mode).setOutputCategoryMask(true).setOutputConfidenceMasks(false).build()
          val task = ImageSegmenter.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.segmentForVideo(image,ms) else task.segment(image)
            requireNotNull(r.categoryMask().orElse(null)).let { mask -> try { val size = Math.multiplyExact(mask.width, mask.height); require(size in 1..4_194_304); val bytes = ByteArray(size); ByteBufferExtractor.extract(mask).duplicate().apply { rewind();get(bytes) }; mapOf("width" to mask.width, "height" to mask.height, "categories" to bytes) } finally { mask.close() } }
          }
        }
        "embed" -> {
          val opts = ImageEmbedder.ImageEmbedderOptions.builder().setBaseOptions(base).setRunningMode(mode).build()
          val task = ImageEmbedder.createFromOptions(context,opts)
          VisionHandle(buffer,task::close,video) { image, ms ->
            val r = if (video) task.embedForVideo(image,ms) else task.embed(image)
            mapOf("embeddings" to r.embeddingResult().embeddings().map { v -> mapOf("headIndex" to v.headIndex(), "headName" to v.headName().orElse(""), "floatEmbedding" to v.floatEmbedding().toList()) })
          }
        }
        else -> throw IllegalArgumentException("Unknown local vision task")
      }
    }
  }
}
