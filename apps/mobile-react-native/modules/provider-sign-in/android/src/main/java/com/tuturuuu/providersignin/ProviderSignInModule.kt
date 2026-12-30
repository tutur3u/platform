package com.tuturuuu.providersignin

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.supervisorScope

class SignInOptions : Record {
  @Field
  val provider: String = ""

  @Field
  val nonceHash: String = ""

  @Field
  val webClientId: String = ""
}

class ProviderSignInModule : Module() {
  @Volatile
  private var running: Job? = null

  override fun definition() = ModuleDefinition {
    Name("TuturuuuProviderSignIn")

    Function("createNonce") { SignInNonce.create() }

    // Whether Google works on this phone shows only when it is asked.
    Function("isAvailable") { options: SignInOptions ->
      options.provider == "google" && options.webClientId.isNotEmpty()
    }

    AsyncFunction("signIn") Coroutine { options: SignInOptions -> signIn(options) }

    AsyncFunction("cancel") Coroutine { -> running?.cancel() }

    AsyncFunction("signOut") Coroutine { ->
      GoogleSignInFlow.signOut(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    }
  }

  private suspend fun signIn(options: SignInOptions): Map<String, String> {
    val activity = appContext.currentActivity
    if (options.provider != "google" || options.webClientId.isEmpty() || activity == null) {
      return GoogleSignInFlow.outcome("unavailable")
    }
    return supervisorScope {
      val attempt = async(Dispatchers.Main) {
        GoogleSignInFlow.signIn(activity, options.webClientId, options.nonceHash)
      }
      running = attempt
      try {
        attempt.await()
      } catch (error: CancellationException) {
        // Goes on only when `cancel` ended the attempt, not the whole module.
        currentCoroutineContext().ensureActive()
        GoogleSignInFlow.outcome("cancelled")
      }
    }
  }
}
