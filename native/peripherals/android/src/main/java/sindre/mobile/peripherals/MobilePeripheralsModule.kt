package sindre.mobile.peripherals

import android.content.Context
import android.hardware.ConsumerIrManager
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
  private fun context(): Context = appContext.reactContext?.applicationContext ?: unavailable()
  private fun usb() = usb ?: UsbSessions(context(), ui).also { usb = it }
  private fun ir(): ConsumerIrManager? = context().getSystemService(Context.CONSUMER_IR_SERVICE) as? ConsumerIrManager
  private fun endSessions() { ui.post { torch?.stop(); usb?.closeAll() } }

  override fun definition() = ModuleDefinition {
    Name("SindreMobilePeripherals")
    AsyncFunction("listUsb") { usb().list() }.runOnQueue(Queues.MAIN)
    AsyncFunction("openUsb") { key: String, reply: Promise -> usb().open(key, reply) }.runOnQueue(Queues.MAIN)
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
    OnActivityEntersBackground { endSessions() }
    OnActivityDestroys { endSessions() }
    OnDestroy { endSessions() }
  }
}
