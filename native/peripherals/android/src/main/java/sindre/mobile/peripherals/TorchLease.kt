package sindre.mobile.peripherals

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Handler
import expo.modules.kotlin.Promise

/** Observe an initially unlit lamp, request a change, then confirm the matching OS callback. */
internal class TorchLease(ctx:Context, private val ui:Handler) {
  private val cam=ctx.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
  private var callback:CameraManager.TorchCallback?=null
  private var target:String?=null
  private var promise:Promise?=null
  private var asked=false
  private var owned=false
  private var closing=false
  private val deadline=Runnable { fail("ERR_SINDRE_UNAVAILABLE","No torch acknowledgement") }
  private fun clear() {
    ui.removeCallbacks(deadline); callback?.let { runCatching { cam?.unregisterTorchCallback(it) } }
    callback=null;target=null;asked=false;owned=false;closing=false
  }
  private fun fail(code:String,message:String){
    val p=promise; promise=null
    val id=target
    if (id != null && (asked || owned)) runCatching { cam?.setTorchMode(id,false) }
    clear(); p?.reject(code,message,null)
  }
  fun stop(){ if(callback!=null)fail("ERR_SINDRE_CANCELLED","Torch released") }
  fun set(on:Boolean,p:Promise){
    val manager=cam ?: return p.reject("ERR_SINDRE_UNSUPPORTED","Camera hardware unavailable",null)
    if(!on){
      if(!owned || target==null){stop();p.resolve(true);return}
      closing=true;promise=p
      try{manager.setTorchMode(target!!,false);ui.postDelayed(deadline,3000)}
      catch(_:Exception){fail("ERR_SINDRE_UNAVAILABLE","Could not stop torch")}
      return
    }
    if(callback!=null||promise!=null)return p.reject("ERR_SINDRE_UNAVAILABLE","Torch is busy",null)
    promise=p
    try {
      val id=manager.cameraIdList.firstOrNull {
        val c=manager.getCameraCharacteristics(it)
        c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE)==true && c.get(CameraCharacteristics.LENS_FACING)==CameraCharacteristics.LENS_FACING_BACK
      }
      if(id==null){fail("ERR_SINDRE_UNSUPPORTED","No rear torch");return}
      target=id
      val listener=object:CameraManager.TorchCallback(){
        override fun onTorchModeUnavailable(cameraId:String){if(cameraId==id && callback===this)fail("ERR_SINDRE_UNAVAILABLE","Torch is in use")}
        override fun onTorchModeChanged(cameraId:String,enabled:Boolean) {
          if(cameraId!=id || callback!==this)return
          when {
            closing && !enabled -> {val reply=promise;promise=null;clear();reply?.resolve(true)}
            closing -> Unit
            owned && !enabled -> { promise=null;clear() }
            owned -> Unit
            !asked && enabled -> fail("ERR_SINDRE_UNAVAILABLE","Torch already in use")
            !asked -> {
              asked=true
              try{manager.setTorchMode(id,true)}catch(_:SecurityException){fail("ERR_SINDRE_PERMISSION","Torch permission denied")}
              catch(_:Exception){fail("ERR_SINDRE_UNAVAILABLE","Torch unavailable")}
            }
            enabled -> {owned=true;ui.removeCallbacks(deadline);val reply=promise;promise=null;reply?.resolve(true)}
          }
        }
      }
      callback=listener
      manager.registerTorchCallback(listener,ui);ui.postDelayed(deadline,3000)
    }catch(_:SecurityException){fail("ERR_SINDRE_PERMISSION","Torch permission denied")}
    catch(_:Exception){fail("ERR_SINDRE_UNAVAILABLE","Torch unavailable")}
  }
}
