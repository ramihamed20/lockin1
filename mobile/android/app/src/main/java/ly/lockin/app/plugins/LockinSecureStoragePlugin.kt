package ly.lockin.app.plugins

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware/AndroidKeyStore-backed AES-256-GCM encrypted key-value storage for
 * Lock-in mobile Bearer access & refresh tokens.
 *
 * Uses the Android Keystore API directly (API 26+) so we do not depend on the
 * deprecated `androidx.security:security-crypto` wrapper.
 */
@CapacitorPlugin(name = "LockinSecureStorage")
class LockinSecureStoragePlugin : Plugin() {

    private val prefs by lazy {
        context.getSharedPreferences(scopedPrefsName(context.packageName), Context.MODE_PRIVATE)
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val key = call.getString("key")?.trim().orEmpty()
        if (key.isEmpty()) {
            call.reject("Storage key is required.")
            return
        }
        val value = call.getString("value").orEmpty()
        try {
            val encrypted = encryptValue(value)
            prefs.edit().putString(key, encrypted).apply()
            call.resolve(JSObject())
        } catch (_: Exception) {
            // Never propagate raw exception details that might include sensitive state.
            call.reject("Failed to encrypt value in Android Keystore.")
        }
    }

    @PluginMethod
    fun get(call: PluginCall) {
        val key = call.getString("key")?.trim().orEmpty()
        if (key.isEmpty()) {
            call.resolve(JSObject().put("value", ""))
            return
        }
        val raw = prefs.getString(key, null)
        if (raw.isNullOrEmpty()) {
            call.resolve(JSObject().put("value", ""))
            return
        }
        try {
            val decrypted = decryptValue(raw)
            call.resolve(JSObject().put("value", decrypted))
        } catch (_: Exception) {
            // Key invalidated (e.g. biometric/lockscreen reset) — clear unreadable entry safely.
            prefs.edit().remove(key).apply()
            call.resolve(JSObject().put("value", ""))
        }
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val key = call.getString("key")?.trim().orEmpty()
        if (key.isNotEmpty()) {
            prefs.edit().remove(key).apply()
        }
        call.resolve(JSObject())
    }

    private fun getOrCreateKey(): SecretKey {
        val alias = scopedKeyAlias(context.packageName)
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun encryptValue(plaintext: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val ciphertext = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val packed = packIvAndCiphertext(cipher.iv, ciphertext)
        return Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    private fun decryptValue(encoded: String): String {
        val packed = Base64.decode(encoded, Base64.NO_WRAP)
        val (iv, ciphertext) = unpackIvAndCiphertext(packed)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintext = cipher.doFinal(ciphertext)
        return String(plaintext, StandardCharsets.UTF_8)
    }

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BITS = 128

        internal fun scopedPrefsName(packageName: String): String {
            val clean = packageName.trim().ifEmpty { "ly.lockin.app" }
            return "${clean}.secure_tokens_v1"
        }

        internal fun scopedKeyAlias(packageName: String): String {
            val clean = packageName.trim().ifEmpty { "ly.lockin.app" }
            return "${clean}.mobile_tokens_aes_gcm_v1"
        }

        internal fun packIvAndCiphertext(iv: ByteArray, ciphertext: ByteArray): ByteArray {
            require(iv.isNotEmpty() && iv.size <= 255) { "Invalid IV length." }
            val out = ByteArray(1 + iv.size + ciphertext.size)
            out[0] = iv.size.toByte()
            System.arraycopy(iv, 0, out, 1, iv.size)
            System.arraycopy(ciphertext, 0, out, 1 + iv.size, ciphertext.size)
            return out
        }

        internal fun unpackIvAndCiphertext(packed: ByteArray): Pair<ByteArray, ByteArray> {
            require(packed.size > 2) { "Corrupted encrypted payload." }
            val ivLen = packed[0].toInt() and 0xFF
            require(ivLen > 0 && packed.size > 1 + ivLen) { "Invalid IV framing." }
            val iv = packed.copyOfRange(1, 1 + ivLen)
            val ciphertext = packed.copyOfRange(1 + ivLen, packed.size)
            return iv to ciphertext
        }
    }
}
