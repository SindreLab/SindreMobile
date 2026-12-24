package sindre.mobile.peripherals

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Handler
import expo.modules.kotlin.Promise
import java.util.UUID

/** Physical USB host only. No serial-number reads, hidden permission APIs or unsolicited opens. All calls run on the main queue. */
internal class UsbSessions(private val ctx: Context, private val ui: Handler) {
  private val manager = ctx.getSystemService(Context.USB_SERVICE) as? UsbManager
  private val listed = mutableMapOf<String, UsbDevice>()
  private val connections = mutableMapOf<String, UsbDeviceConnection>()
  private val waits = mutableMapOf<String, () -> Unit>()
  private fun host(): UsbManager {
    if (!ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)) unsupported()
    return manager ?: unsupported()
  }
  fun list(): List<Map<String, Any>> {
    val devices = host().deviceList.values.toList()
    val gone = listed.filterValues { old -> devices.none { it.deviceId == old.deviceId && it.deviceName == old.deviceName } }.keys.toList()
    gone.forEach { close(it); listed.remove(it) }
    return devices.map { device ->
      val key = listed.entries.firstOrNull { it.value.deviceId == device.deviceId && it.value.deviceName == device.deviceName }?.key
        ?: UUID.randomUUID().toString().also { listed[it] = device }
      mapOf("id" to key, "vendorId" to device.vendorId, "productId" to device.productId)
    }
  }
  private fun current(dev: UsbDevice): UsbDevice? =
    host().deviceList[dev.deviceName]?.takeIf { it.deviceId == dev.deviceId && it.vendorId == dev.vendorId && it.productId == dev.productId }
  fun open(key: String, p: Promise) {
    val known = listed[key] ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Select an attached device first",null)
    val device = current(known) ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Device disconnected",null)
    if (connections.containsKey(key) || waits.containsKey(key)) return p.reject("ERR_SINDRE_UNAVAILABLE","Device is busy",null)
    val usb = host()
    fun openGranted() {
      try {
        val now = current(device) ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Device disconnected",null)
        if (!usb.hasPermission(now)) return p.reject("ERR_SINDRE_PERMISSION","USB access not granted",null)
        val link = usb.openDevice(now) ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Device could not be opened",null)
        connections[key] = link
        p.resolve(true)
      } catch (_: SecurityException) { p.reject("ERR_SINDRE_PERMISSION","USB access denied",null) }
      catch (_: Exception) { p.reject("ERR_SINDRE_UNAVAILABLE","USB device unavailable",null) }
    }
    if (usb.hasPermission(device)) { openGranted(); return }
    val action = ctx.packageName + ".sindremobile.USB." + UUID.randomUUID()
    val token = PendingIntent.getBroadcast(ctx,0,Intent(action).setPackage(ctx.packageName),PendingIntent.FLAG_IMMUTABLE)
    var settled = false
    var registered = false
    lateinit var receiver: BroadcastReceiver
    lateinit var deadline: Runnable
    fun release(): Boolean {
      if (settled) return false
      settled = true; waits.remove(key); ui.removeCallbacks(deadline)
      if (registered) runCatching { ctx.unregisterReceiver(receiver) }
      token.cancel()
      return true
    }
    receiver = object: BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action == action && release()) openGranted()
      }
    }
    deadline = Runnable { if (release()) p.reject("ERR_SINDRE_UNAVAILABLE","USB permission prompt expired",null) }
    try {
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(receiver,IntentFilter(action),Context.RECEIVER_NOT_EXPORTED)
      else {
        @Suppress("DEPRECATION")
        ctx.registerReceiver(receiver,IntentFilter(action))
      }
      registered = true
      waits[key] = { if (release()) p.reject("ERR_SINDRE_CANCELLED","USB request cancelled",null) }
      ui.postDelayed(deadline,90_000)
      usb.requestPermission(device,token)
    } catch (_: SecurityException) {
      if (release()) p.reject("ERR_SINDRE_PERMISSION","USB access denied",null)
    } catch (_: Exception) {
      if (release()) p.reject("ERR_SINDRE_UNAVAILABLE","USB permission prompt unavailable",null)
    }
  }
  fun close(key: String) { waits[key]?.invoke(); connections.remove(key)?.close() }
  fun closeAll() { (connections.keys + waits.keys).toList().forEach(::close) }
}
