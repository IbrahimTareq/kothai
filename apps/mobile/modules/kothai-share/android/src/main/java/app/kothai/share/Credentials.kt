package app.kothai.share

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** The server address and key, encrypted with a key that never leaves the Android Keystore. */
class Credentials(private val context: Context) {
  data class Value(val server: String, val token: String, val keyName: String, val keyId: String)

  private val prefs get() = context.getSharedPreferences("kothai-credentials", Context.MODE_PRIVATE)

  // Null also when it cannot be decrypted: restored to another phone, the file
  // comes along and the Keystore's key does not. That reads as not connected.
  fun read(): Value? = runCatching {
    val sealed = Base64.decode(prefs.getString("sealed", null) ?: return null, Base64.NO_WRAP)
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, IV))
    val o = JSONObject(cipher.doFinal(sealed, IV, sealed.size - IV).decodeToString())
    Value(o.getString("server"), o.getString("token"), o.getString("keyName"), o.getString("keyId"))
  }.getOrNull()

  fun write(value: Value) {
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val plain = JSONObject().put("server", value.server).put("token", value.token)
      .put("keyName", value.keyName).put("keyId", value.keyId).toString().toByteArray()
    val sealed = cipher.iv + cipher.doFinal(plain)
    prefs.edit().putString("sealed", Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
  }

  fun clear() {
    prefs.edit().clear().commit()
  }

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(spec)
      generateKey()
    }
  }

  private companion object {
    const val AES = "AES/GCM/NoPadding"
    const val ALIAS = "kothai-credentials"
    const val IV = 12
  }
}
