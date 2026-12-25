package sindre.mobile.screen

import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** 调用只打开可见原生确认；最后交付本应用缓存目录内的无声 MP4。 */
class ScreenRecordingModule : Module() {
  private val owner = Any()
  override fun definition() = ModuleDefinition {
    Name("SindreScreenRecording")
    AsyncFunction("record") { seconds: Int, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) promise.reject("ERR_SCREEN_UNAVAILABLE", "No foreground activity", null)
      else CaptureSession.open(activity, seconds, owner, object : CaptureSession.Listener {
        override fun success(id: String, uri: String, bytes: Long, durationMs: Long) {
          promise.resolve(mapOf("id" to id, "uri" to uri, "bytes" to bytes, "durationMs" to durationMs))
        }
        override fun failed(code: String) { promise.reject(code, "Screen recording did not complete", null) }
      })
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopRecording") { CaptureSession.stopFor(owner) }.runOnQueue(Queues.MAIN)
    AsyncFunction("release") { id: String ->
      val context = appContext.reactContext
      context != null && CaptureSession.releaseClip(context, id)
    }
    OnDestroy {
      Handler(Looper.getMainLooper()).post { CaptureSession.abandon(owner) }
    }
  }
}
