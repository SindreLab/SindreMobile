package expo.modules.sindrelocal

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayInputStream
import java.math.BigInteger
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Calendar
import java.util.Date
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedKeyManager
import javax.security.auth.x500.X500Principal

/** 只保存本机系统密钥库的别名；私钥不返回 JS、不放在应用包，也不跨设备复用。 */
class SindreLocalHttpsModule : Module() {
  private val alias = "sindremobile.local-transfer.v1"
  @Volatile private var server: LocalHttpsServer? = null
  private val guard = Any()
  private var subscription: android.net.ConnectivityManager.NetworkCallback? = null
  private fun networks() = requireNotNull(appContext.reactContext).getSystemService(android.net.ConnectivityManager::class.java)!!
  private fun currentLan(): List<String> {
    val manager=networks()
    val network=manager.activeNetwork ?: return emptyList()
    val caps=manager.getNetworkCapabilities(network) ?: return emptyList()
    if(caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) ||
        !(caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET)))return emptyList()
    return manager.getLinkProperties(network)?.linkAddresses.orEmpty().map { it.address }.filter {
      !it.isLoopbackAddress && !it.isAnyLocalAddress && !it.isMulticastAddress &&
        (it.isSiteLocalAddress || (it.address.size==16 && (it.address[0].toInt() and 254)==252))
    }.mapNotNull { it.hostAddress?.substringBefore('%') }.distinct()
  }
  private var expiry: java.util.concurrent.ScheduledExecutorService? = null
  private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  @Synchronized private fun ensureCertificate(): X509Certificate {
    if (!keyStore().containsAlias(alias)) {
      val now = Calendar.getInstance()
      val until = Calendar.getInstance().apply { add(Calendar.YEAR, 5) }
      val parameters = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512)
        .setCertificateSubject(X500Principal("CN=SindreMobile Local Transfer"))
        .setCertificateSerialNumber(BigInteger(120, SecureRandom()).add(BigInteger.ONE))
        .setCertificateNotBefore(Date(now.timeInMillis - 86400000L)).setCertificateNotAfter(until.time).build()
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore").apply { initialize(parameters); generateKeyPair() }
    }
    return (keyStore().getCertificate(alias) as X509Certificate).apply { checkValidity() }
  }
  private fun trust(local: X509Certificate, other: X509Certificate): SSLContext {
    val key = keyStore().getKey(alias,null) as PrivateKey
    val manager = object : X509ExtendedKeyManager() {
      override fun getPrivateKey(a: String?) = if (a==alias) key else null
      override fun getCertificateChain(a: String?) = if(a==alias) arrayOf(local) else null
      override fun chooseServerAlias(kind:String?,issuers:Array<out Principal>?,socket:Socket?) = if(kind == "EC") alias else null
      override fun chooseClientAlias(kinds:Array<out String>?,issuers:Array<out Principal>?,socket:Socket?) = if(kinds?.contains("EC")==true) alias else null
      override fun getClientAliases(kind:String?,issuers:Array<out Principal>?) = if(kind=="EC") arrayOf(alias) else null
      override fun getServerAliases(kind:String?,issuers:Array<out Principal>?) = getClientAliases(kind,issuers)
    }
    val trusted = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null,null); setCertificateEntry("chosen",other) }
    val tm = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(trusted) }
    return SSLContext.getInstance("TLS").apply { init(arrayOf(manager),tm.trustManagers,SecureRandom()) }
  }
  private fun needsPermission(): Boolean {
    val context=requireNotNull(appContext.reactContext)
    return android.os.Build.VERSION.SDK_INT>=37 && context.applicationInfo.targetSdkVersion>=37
  }
  private fun close() { synchronized(guard) {
    subscription?.let { try{networks().unregisterNetworkCallback(it)}catch(_:Exception){ } };subscription=null
    expiry?.shutdownNow();expiry=null
    val old=server;server=null;old?.stop()
    if(old!=null)try { sendEvent("localRequest",mapOf("kind" to "stopped","id" to "listener")) } catch(_:Exception) { }
  } }
  override fun definition() = ModuleDefinition {
    Name("SindreLocalHttps")
    Events("localRequest")
    Function("needsLocalPermission") { needsPermission() }
    AsyncFunction("getLocalAddress") {
      val addresses=currentLan()
      addresses.filter { !it.contains(':') }.singleOrNull() ?: addresses.singleOrNull()
    }
    OnActivityEntersBackground { close() }
    OnDestroy { close() }
    AsyncFunction("getIdentity") {
      val c=ensureCertificate()
      mapOf("certificate" to "-----BEGIN CERTIFICATE-----\n"+Base64.encodeToString(c.encoded,Base64.NO_WRAP)+"\n-----END CERTIFICATE-----",
        "fingerprint" to LocalHttpsServer.fingerprint(c))
    }
    AsyncFunction("start") { address:String, port:Int, pem:String, fingerprint:String, windowMs:Int ->
      synchronized(guard) {
        require(server==null && port in 0..65535 && windowMs in 1000..1800000 && pem.length in 1..16384)
        val verifiedAddress=LocalHttpsServer.localAddress(address)
        val context=requireNotNull(appContext.reactContext)
        if(address!="127.0.0.1" && address!="::1" && needsPermission()) {
          require(context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK")==android.content.pm.PackageManager.PERMISSION_GRANTED)
        }
        val activity=requireNotNull(appContext.currentActivity)
        require(!activity.isFinishing && !activity.isDestroyed && activity.hasWindowFocus())
        val local=ensureCertificate()
        val peer=CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(pem.toByteArray())) as X509Certificate
        peer.checkValidity()
        require(fingerprint.equals(LocalHttpsServer.fingerprint(peer),true) && !local.encoded.contentEquals(peer.encoded))
        val listen=object : LocalHttpsServer.Listener {
          override fun request(id:String,method:String,path:String,peer:String,json:String?) = sendEvent("localRequest",
            mapOf("kind" to "request","id" to id,"method" to method,"path" to path,"peer" to peer,"json" to json))
          override fun progress(id:String,bytes:Long) = sendEvent("localRequest",mapOf("kind" to "progress","id" to id,"size" to bytes.toDouble()))
          override fun stored(id:String,bytes:Long,digest:String,fileUri:String) = sendEvent("localRequest",
            mapOf("kind" to "stored","id" to id,"size" to bytes.toDouble(),"digest" to digest,"uri" to fileUri))
          override fun ended(id:String) = sendEvent("localRequest",mapOf("kind" to "ended","id" to id))
        }
        val outside = address!="127.0.0.1" && address!="::1"
        val manager=networks()
        val original=if(outside) requireNotNull(manager.activeNetwork) else null
        if(outside)require(currentLan().any { java.net.InetAddress.getByName(it).hostAddress == verifiedAddress })
        val next=LocalHttpsServer(address,port,trust(local,peer),peer,context.cacheDir,listen)
        try { next.start(15000,true);server=next
          if(original!=null) {
            val watch=object:android.net.ConnectivityManager.NetworkCallback() {
              override fun onLost(network:android.net.Network){ if(network==original) close() }
              override fun onAvailable(network:android.net.Network){ if(network!=original) close() }
            }
            manager.registerDefaultNetworkCallback(watch);subscription=watch
            require(manager.activeNetwork==original)
          }
          expiry=Executors.newSingleThreadScheduledExecutor().also { timer->timer.schedule(Runnable { close() },windowMs.toLong(),TimeUnit.MILLISECONDS) }
          mapOf("port" to next.listeningPort, "fingerprint" to LocalHttpsServer.fingerprint(local))
        } catch(e:Exception){if(server===next)close() else next.stop();throw e}
      }
    }
    Function("allowBody") { id:String,size:Double -> if(size.isFinite()&&size%1.0==0.0)server?.allowBody(id,size.toLong());Unit }
    Function("reply") { id:String,status:Int,body:String -> if(status in 200..599)server?.reply(id,status,body);Unit }
    AsyncFunction("stop") { close() }
  }
}
