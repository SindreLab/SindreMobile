package expo.modules.sindredevicevault

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** 密钥只在 AndroidKeyStore 中生成及运算。此模块无文件、网络或普通首选项权限。 */
class SindreDeviceVaultModule : Module() {
  companion object {
    private val keyLock = Any()
    private val idPattern = Regex("[A-Za-z0-9._-]{1,72}")
    private const val provider = "AndroidKeyStore"
    private const val maxBytes = 8 * 1024 * 1024
  }
  private fun alias(scope: String, id: String): String {
    require(idPattern.matches(scope) && idPattern.matches(id))
    val hex = "0123456789abcdef"
    fun hexId(value: String) = buildString { value.forEach { c -> append(hex[c.code ushr 4]); append(hex[c.code and 15]) } }
    return "sm.ownedfile.v1:${hexId(scope)}:${hexId(id)}"
  }
  private fun store() = KeyStore.getInstance(provider).apply { load(null) }
  private fun key(label: String) =
    (store().getKey(label, null) as? SecretKey)?.takeIf { it.algorithm == "AES" }
      ?: error("Owned file key unavailable")

  override fun definition() = ModuleDefinition {
    Name("SindreDeviceVault")
    AsyncFunction("keyStore") { store(); "android-keystore" }
    AsyncFunction("hasKey") { scope: String, id: String -> store().containsAlias(alias(scope, id)) }
    AsyncFunction("provision") { scope: String, id: String ->
      synchronized(keyLock) {
        val label = alias(scope, id)
        val keyStore = store()
        if (keyStore.containsAlias(label)) { key(label); "exists" } else {
          val spec = KeyGenParameterSpec.Builder(label, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true).build()
          KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, provider).apply { init(spec) }.generateKey()
          "created"
        }
      }
    }
    AsyncFunction("remove") { scope: String, id: String ->
      synchronized(keyLock) {
        val label = alias(scope, id)
        val keyStore = store()
        if (!keyStore.containsAlias(label)) false else { keyStore.deleteEntry(label); true }
      }
    }
    AsyncFunction("seal") { scope: String, id: String, bytes: ByteArray ->
      require(bytes.size <= maxBytes)
      val label = alias(scope, id)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      // Keystore generates a fresh IV for each encryption; no caller-supplied nonce.
      cipher.init(Cipher.ENCRYPT_MODE, key(label))
      cipher.updateAAD(label.toByteArray(Charsets.UTF_8))
      val iv = cipher.iv
      check(iv.size == 12)
      iv + cipher.doFinal(bytes)
    }
    AsyncFunction("open") { scope: String, id: String, bytes: ByteArray ->
      require(bytes.size in 28..(maxBytes + 28))
      val label = alias(scope, id)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key(label), GCMParameterSpec(128, bytes, 0, 12))
      cipher.updateAAD(label.toByteArray(Charsets.UTF_8))
      cipher.doFinal(bytes, 12, bytes.size - 12)
    }
  }
}
