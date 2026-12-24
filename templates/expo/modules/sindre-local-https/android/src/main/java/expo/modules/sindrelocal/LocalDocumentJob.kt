package expo.modules.sindrelocal

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import expo.modules.kotlin.Promise
import java.io.File
import java.io.FileInputStream
import java.net.Proxy
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext

/** 一个已选择文件、一个已核对联系人和一个可撤销的前台任务，不让读文件阻塞 JS 或停止请求。 */
internal class LocalDocumentJob(val id:String,private val context:Context,address:String,port:Int,ms:Int,tls:SSLContext,
  peer:X509Certificate,private val progress:(Long)->Unit,private val expired:()->Unit):AutoCloseable {
  private val manager=context.getSystemService(ConnectivityManager::class.java)!!
  private val network:Network?=if(address=="127.0.0.1"||address=="::1")null else requireNotNull(manager.activeNetwork)
  private val executor=Executors.newSingleThreadExecutor()
  private val timer=Executors.newSingleThreadScheduledExecutor()
  private var watcher:ConnectivityManager.NetworkCallback?=null
  @Volatile private var closed=false
  private val sender=LocalHttpsSender(address,port,ms,tls,peer){url->
    require(!closed && (network==null || manager.activeNetwork==network))
    (if(network!=null)network.openConnection(url,Proxy.NO_PROXY) else url.openConnection(Proxy.NO_PROXY)) as HttpsURLConnection
  }
  fun start(ms:Int){
    try{
      if(network!=null){
        val caps=requireNotNull(manager.getNetworkCapabilities(network))
        require(!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
          (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)))
        val watch=object:ConnectivityManager.NetworkCallback(){
          override fun onLost(n:Network){if(n==network)expired()}
          override fun onAvailable(n:Network){if(n!=network)expired()}
        }
        manager.registerDefaultNetworkCallback(watch);watcher=watch
        require(manager.activeNetwork==network)
      }
      timer.schedule(Runnable {expired()},ms.toLong(),TimeUnit.MILLISECONDS)
    }catch(e:Exception){close();throw e}
  }
  fun run(promise:Promise,operation:()->Map<String,Any>) {
    try{executor.execute{try{require(!closed);promise.resolve(operation())}catch(e:Exception){promise.reject("E_LOCAL_SEND","文件或网络不可用，未获完整收件确认。",null)}}}
    catch(e:Exception){promise.reject("E_LOCAL_SEND","前台发件窗口已关闭。",null)}
  }
  fun prepare(json:String)=sender.prepare(json)
  fun upload(session:String,token:String,uri:String,size:Double):Map<String,Any>{
    require(size.isFinite() && size%1.0==0.0 && size in 1.0..1073741824.0 && uri.length<=4096)
    return sender.upload(session,token,size.toLong(),{
      val u=Uri.parse(uri)
      require(u.encodedFragment==null && u.encodedQuery==null)
      when(u.scheme){
        "content" -> requireNotNull(context.contentResolver.openInputStream(u))
        "file" -> {
          require(u.host.isNullOrEmpty());val file=File(requireNotNull(u.path)).canonicalFile
          // 官方文档选择器复制到 cache/DocumentPicker；不开放任意路径扫描或应用私有配置。
          val base=File(context.cacheDir,"DocumentPicker").canonicalFile
          require(file.path.startsWith(base.path+File.separator) && file.isFile && file.length()==size.toLong())
          FileInputStream(file)
        }
        else -> throw IllegalArgumentException()
      }
    },{n->progress(n)})
  }
  @Synchronized override fun close(){
    if(closed)return;closed=true;sender.close()
    watcher?.let{try{manager.unregisterNetworkCallback(it)}catch(_:Exception){}};watcher=null
    timer.shutdownNow();executor.shutdown()
  }
}
