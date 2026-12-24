package sindre.mobile.peripherals

import android.content.Context
import android.hardware.ConsumerIrManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

internal fun unsupported(): Nothing = throw CodedException("ERR_SINDRE_UNSUPPORTED", "Hardware API is unavailable", null)
internal fun unavailable(): Nothing = throw CodedException("ERR_SINDRE_UNAVAILABLE", "Hardware is not available for this operation", null)

class MobilePeripheralsModule : Module() {
  private val ui = Handler(Looper.getMainLooper())
  private var usb: UsbSessions? = null
  private var torch: TorchLease? = null
  @Volatile private var paused = false
  private fun context(): Context = appContext.reactContext?.applicationContext ?: unavailable()
  private fun usb() = usb ?: UsbSessions(context(), ui).also { usb = it }
  private fun ir(): ConsumerIrManager? = context().getSystemService(Context.CONSUMER_IR_SERVICE) as? ConsumerIrManager
  private var proximityListener: SensorEventListener? = null
  private var proximityManager: SensorManager? = null
  private fun stopProximity() {
    val listener = proximityListener ?: return
    proximityListener = null
    proximityManager?.unregisterListener(listener)
    proximityManager = null
  }
  private fun startProximity(): Boolean {
    if (paused || proximityListener != null) unavailable()
    val manager = context().getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return false
    val sensor = manager.getDefaultSensor(Sensor.TYPE_PROXIMITY) ?: return false
    if (!sensor.maximumRange.isFinite() || sensor.maximumRange <= 0f) return false
    val listener = object : SensorEventListener {
      override fun onSensorChanged(event: SensorEvent) {
        if (proximityListener !== this) return
        val distance = event.values.firstOrNull() ?: return
        if (distance.isFinite() && distance >= 0f) {
          sendEvent("onSindreProximity", mapOf("near" to (distance < minOf(5f, sensor.maximumRange))))
        }
      }
      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
    }
    proximityListener = listener
    proximityManager = manager
    try {
      if (manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL, ui)) return true
      stopProximity(); return false
    } catch (error: Exception) { stopProximity(); throw error }
  }
  private fun endSessions(all:Boolean) { ui.post { stopProximity(); torch?.stop(); if(all) usb?.closeAll() else usb?.closeConnections() } }

  override fun definition() = ModuleDefinition {
    Name("SindreMobilePeripherals")
    Events("onSindreProximity")
    AsyncFunction("startProximity") { startProximity() }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopProximity") { stopProximity() }.runOnQueue(Queues.MAIN)
    AsyncFunction("presentCalendar") { event: Map<String,Any?> -> if(paused) unavailable(); SystemActions.calendar(appContext.currentActivity ?: unavailable(), event) }.runOnQueue(Queues.MAIN)
    AsyncFunction("appPresence") { target:String -> SystemActions.presence(context(),target) }
    AsyncFunction("launchApp") { target:String -> if(paused) unavailable(); SystemActions.launch(appContext.currentActivity ?: unavailable(),target) }.runOnQueue(Queues.MAIN)
    AsyncFunction("appSettings") { target:String -> if(paused) unavailable(); SystemActions.settings(appContext.currentActivity ?: unavailable(),target) }.runOnQueue(Queues.MAIN)
    AsyncFunction("installWithUI") { uri:String -> if(paused) unavailable(); SystemActions.install(appContext.currentActivity ?: unavailable(),uri) }.runOnQueue(Queues.MAIN)
    AsyncFunction("uninstallWithUI") { target:String -> if(paused) unavailable(); SystemActions.uninstall(appContext.currentActivity ?: unavailable(),target) }.runOnQueue(Queues.MAIN)
    AsyncFunction("listUsb") { usb().list() }.runOnQueue(Queues.MAIN)
    AsyncFunction("authorizeUsb") { key: String, attempt: String, reply: Promise -> if(paused) unavailable(); usb().authorize(key, attempt, reply) }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelUsbAuthorization") { attempt: String -> usb?.cancel(attempt); Unit }.runOnQueue(Queues.MAIN)
    AsyncFunction("openUsb") { key: String, reply: Promise -> if(paused) unavailable(); usb().open(key, reply) }.runOnQueue(Queues.MAIN)
    AsyncFunction("closeUsb") { key: String -> usb?.close(key); Unit }.runOnQueue(Queues.MAIN)
    AsyncFunction("setTorch") { on: Boolean, reply: Promise ->
      if (!on && torch == null) reply.resolve(true)
      else (torch ?: TorchLease(context(), ui).also { torch = it }).set(on, reply)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hasInfraredEmitter") { ir()?.hasIrEmitter() == true }
    AsyncFunction("transmitInfrared") { freq: Int, pattern: List<Int> ->
      val emitter = ir()?.takeIf { it.hasIrEmitter() } ?: unsupported()
      if (freq <= 0 || pattern.isEmpty() || pattern.size > 4096 || pattern.any { it <= 0 } ||
        pattern.sumOf { it.toLong() } >= 2_000_000L) throw CodedException("Invalid IR waveform")
      val ranges = emitter.carrierFrequencies
      if (ranges == null || ranges.none { freq >= it.minFrequency && freq <= it.maxFrequency }) unsupported()
      try { emitter.transmit(freq, pattern.toIntArray()) }
      catch (_: SecurityException) { throw CodedException("ERR_SINDRE_PERMISSION","Infrared permission denied",null) }
    }
    OnActivityEntersForeground { paused=false }
    OnActivityEntersBackground { paused=true; endSessions(false) }
    OnActivityDestroys { endSessions(true) }
    OnDestroy { endSessions(true) }
  }
}
