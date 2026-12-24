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
  private val awaitingDevice = mutableMapOf<String, String>()
  private var detachListener: BroadcastReceiver? = null
  private fun monitorConnections() {
    if (detachListener != null) return
    val r = object: BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action == UsbManager.ACTION_USB_DEVICE_DETACHED) list()
      }
    }
    if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r,IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED),Context.RECEIVER_NOT_EXPORTED)
    else {
      @Suppress("DEPRECATION")
      ctx.registerReceiver(r,IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED))
    }
    detachListener = r
  }
  private fun retireMonitor() {
    if (connections.isNotEmpty()) return
    detachListener?.let { runCatching { ctx.unregisterReceiver(it) } }; detachListener = null
  }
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
  /** No file descriptor is opened during consent, including grant callbacks when the app is paused. */
  fun authorize(key: String, attempt: String, p: Promise) {
    val known = listed[key] ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Select an attached device first",null)
    val device = current(known) ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Device disconnected",null)
    if (connections.containsKey(key) || awaitingDevice.containsKey(key) || waits.containsKey(attempt))
      return p.reject("ERR_SINDRE_UNAVAILABLE","Device is busy",null)
    val usb = host()
    if (usb.hasPermission(device)) { p.resolve(true); return }
    val action = ctx.packageName + ".sindremobile.USB." + UUID.randomUUID()
    val token = PendingIntent.getBroadcast(ctx,0,Intent(action).setPackage(ctx.packageName),PendingIntent.FLAG_IMMUTABLE)
    var settled = false
    var registered = false
    lateinit var receiver: BroadcastReceiver
    lateinit var deadline: Runnable
    fun release(): Boolean {
      if (settled) return false
      settled = true; waits.remove(attempt); awaitingDevice.remove(key); ui.removeCallbacks(deadline)
      if (registered) runCatching { ctx.unregisterReceiver(receiver) }
      token.cancel()
      return true
    }
    receiver = object: BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action != action || !release()) return
        // A broadcast is only a wake signal. Always re-read the authoritative OS grant and attachment.
        val now = current(device)
        if (now == null) p.reject("ERR_SINDRE_UNAVAILABLE","Device disconnected",null)
        else if (usb.hasPermission(now)) p.resolve(true)
        else p.reject("ERR_SINDRE_PERMISSION","USB access not granted",null)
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
      awaitingDevice[key] = attempt
      waits[attempt] = { if (release()) p.reject("ERR_SINDRE_CANCELLED","USB request cancelled",null) }
      ui.postDelayed(deadline,90_000)
      usb.requestPermission(device,token)
    } catch (_: SecurityException) {
      if (release()) p.reject("ERR_SINDRE_PERMISSION","USB access denied",null)
    } catch (_: Exception) {
      if (release()) p.reject("ERR_SINDRE_UNAVAILABLE","USB permission prompt unavailable",null)
    }
  }
  fun cancel(attempt: String) { waits[attempt]?.invoke() }
  /** Called separately after explicit consent and returning to the foreground; never shows a dialog. */
  fun open(key: String, p: Promise) {
    val device = listed[key]?.let { current(it) } ?: return p.reject("ERR_SINDRE_UNAVAILABLE","Device disconnected",null)
    if (connections.containsKey(key) || awaitingDevice.containsKey(key)) return p.reject("ERR_SINDRE_UNAVAILABLE","Device is busy",null)
    val usb = host()
    if (!usb.hasPermission(device)) return p.reject("ERR_SINDRE_PERMISSION","USB access not granted",null)
    try {
      monitorConnections()
      val link = usb.openDevice(device)
      if (link == null) { retireMonitor(); p.reject("ERR_SINDRE_UNAVAILABLE","Device could not be opened",null); return }
      connections[key] = link; p.resolve(true)
    } catch (_: SecurityException) { retireMonitor(); p.reject("ERR_SINDRE_PERMISSION","USB access denied",null) }
      catch (_: Exception) { retireMonitor(); p.reject("ERR_SINDRE_UNAVAILABLE","USB device unavailable",null) }
  }
  fun close(key: String) { awaitingDevice[key]?.let(::cancel); connections.remove(key)?.close(); retireMonitor() }
  fun closeConnections() { connections.keys.toList().forEach(::close) }
  fun closeAll() { closeConnections(); waits.keys.toList().forEach(::cancel) }
}
