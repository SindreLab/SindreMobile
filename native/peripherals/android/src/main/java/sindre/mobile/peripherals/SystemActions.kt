package sindre.mobile.peripherals

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import android.provider.Settings

/** 只向系统转交用户操作；不请求查询全部应用、不静默安装或卸载。 */
internal object SystemActions {
  private val packageName = Regex("[A-Za-z][\\w]*(\\.[A-Za-z][\\w]*)+")
  private fun valid(target:String) = target.length <= 255 && packageName.matches(target)
  private fun show(a:Activity,i:Intent):Boolean = try { a.startActivity(i); true } catch(_: android.content.ActivityNotFoundException){ false }
    catch (_:SecurityException){ false }
  fun presence(c:Context,target:String):String {
    if(!valid(target))return "unknown"
    return try {
      @Suppress("DEPRECATION")
      c.packageManager.getApplicationInfo(target,0)
      "visible"
    } catch (_:PackageManager.NameNotFoundException) { if(Build.VERSION.SDK_INT < 30) "not_installed" else "unknown" }
      catch (_:SecurityException){ "unknown" }
  }
  fun launch(a:Activity,target:String):Boolean {
    if(!valid(target))return false
    val intent=a.packageManager.getLaunchIntentForPackage(target) ?: return false
    return show(a,intent)
  }
  fun settings(a:Activity,target:String):Boolean = valid(target) && show(a,Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package",target,null)))
  fun uninstall(a:Activity,target:String):Boolean = valid(target) && show(a,Intent(Intent.ACTION_DELETE,Uri.fromParts("package",target,null)))
  fun install(a:Activity,local:String):Boolean {
    val uri=Uri.parse(local)
    if(uri.scheme!="content" || uri.authority.isNullOrBlank())return false
    if(Build.VERSION.SDK_INT>=26) {
      val allowed=try { a.packageManager.canRequestPackageInstalls() } catch (_:SecurityException) { false }
      if(!allowed)return false
    }
    return show(a,Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }
  fun calendar(a:Activity,v:Map<String,Any?>):Boolean {
    val title=v["title"] as? String ?: return false
    val start=(v["start"] as? Number)?.toLong() ?: return false
    val end=(v["end"] as? Number)?.toLong() ?: return false
    if(title.isBlank() || end<=start)return false
    val intent=Intent(Intent.ACTION_INSERT,CalendarContract.Events.CONTENT_URI)
      .putExtra(CalendarContract.Events.TITLE,title)
      .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME,start)
      .putExtra(CalendarContract.EXTRA_EVENT_END_TIME,end)
    (v["location"] as? String)?.let{ intent.putExtra(CalendarContract.Events.EVENT_LOCATION,it) }
    (v["notes"] as? String)?.let{ intent.putExtra(CalendarContract.Events.DESCRIPTION,it) }
    return show(a,intent)
  }
}
