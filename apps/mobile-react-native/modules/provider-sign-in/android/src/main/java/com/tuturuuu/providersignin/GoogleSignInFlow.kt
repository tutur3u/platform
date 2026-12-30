package com.tuturuuu.providersignin

import android.app.Activity
import android.content.Context
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException

/**
 * Google's sign-in sheet through Credential Manager. Answers carry no text of a
 * library, because that can name the account.
 */
internal object GoogleSignInFlow {
  /** `nonceHash` is the SHA-256 the ID token must carry. */
  suspend fun signIn(
    activity: Activity,
    webClientId: String,
    nonceHash: String
  ): Map<String, String> {
    val option = GetSignInWithGoogleOption.Builder(webClientId).setNonce(nonceHash).build()
    val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
    return try {
      token(CredentialManager.create(activity).getCredential(activity, request))
    } catch (error: GetCredentialException) {
      outcome(failure(error))
    }
  }

  /** Lets the next person choose an account. */
  suspend fun signOut(context: Context) {
    CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
  }

  fun outcome(name: String) = mapOf("outcome" to name)

  private fun token(response: GetCredentialResponse): Map<String, String> {
    val credential = response.credential
    if (credential !is CustomCredential || credential.type !in TOKEN_TYPES) return outcome("failed")
    return try {
      val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
      mapOf("outcome" to "token", "idToken" to idToken)
    } catch (error: GoogleIdTokenParsingException) {
      outcome("failed")
    }
  }

  private fun failure(error: GetCredentialException): String {
    val message = error.message.orEmpty()
    return when {
      // Play services starts its messages with its own status code. 7 is a
      // network error. 16 is also sent when nobody closed the sheet, for
      // example for an app Google does not know.
      message.startsWith("[7]") || message.startsWith("7:") -> "offline"
      error is GetCredentialCancellationException ->
        if (message.startsWith("[16]")) "failed" else "cancelled"
      error is NoCredentialException ||
        error is GetCredentialProviderConfigurationException ||
        error is GetCredentialUnsupportedException -> "unavailable"
      else -> "failed"
    }
  }

  private val TOKEN_TYPES = setOf(
    GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL,
    GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL
  )
}
