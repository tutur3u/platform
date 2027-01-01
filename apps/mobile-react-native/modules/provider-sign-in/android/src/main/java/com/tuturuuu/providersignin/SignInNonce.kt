package com.tuturuuu.providersignin

import android.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom

/** A single-use value that ties a provider's token to one sign-in attempt. */
internal object SignInNonce {
  /**
   * `raw` goes to the Tuturuuu server only. `hash`, its SHA-256 in lowercase
   * hex, goes to Google.
   */
  fun create(): Map<String, String> {
    val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
    val raw = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.US_ASCII))
    val hash = digest.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
    return mapOf("raw" to raw, "hash" to hash)
  }
}
