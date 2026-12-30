import ExpoModulesCore

struct SignInOptions: Record {
  @Field var provider = ""
  @Field var nonceHash = ""
  @Field var iosClientId = ""
  @Field var webClientId = ""
}

struct NonceUnavailable: Error {}

public final class ProviderSignInModule: Module {
  private let google = GoogleSignInFlow()
  private let apple = AppleSignInFlow()

  public func definition() -> ModuleDefinition {
    Name("TuturuuuProviderSignIn")

    Function("createNonce") { () throws -> [String: String] in
      guard let nonce = SignInNonce() else { throw NonceUnavailable() }
      return ["raw": nonce.raw, "hash": nonce.hash]
    }

    Function("isAvailable") { (options: SignInOptions) -> Bool in
      switch options.provider {
      case "apple": return true
      case "google": return GoogleSignInFlow.isAvailable(clientId: options.iosClientId)
      default: return false
      }
    }

    AsyncFunction("signIn") { (options: SignInOptions, promise: Promise) in
      let answer = { (outcome: SignInOutcome) in promise.resolve(outcome.dictionary) }
      let screen = self.appContext?.utilities?.currentViewController()
      switch options.provider {
      case "apple":
        self.apple.start(
          nonceHash: options.nonceHash, window: screen?.view.window, completion: answer)
      case "google":
        self.google.start(
          clientId: options.iosClientId,
          serverClientId: options.webClientId,
          nonceHash: options.nonceHash,
          presenting: screen,
          completion: answer)
      default: answer(.unavailable)
      }
    }.runOnQueue(.main)

    // Google's sheet has no way to be closed from outside; a person closes it.
    AsyncFunction("cancel") {
      self.apple.cancel()
    }.runOnQueue(.main)

    AsyncFunction("signOut") {
      self.google.signOut()
    }.runOnQueue(.main)

    View(AppleSignInButton.self) {
      Events("onButtonPress")
      Prop("dark") { (view: AppleSignInButton, dark: Bool) in view.dark = dark }
      Prop("cornerRadius") { (view: AppleSignInButton, radius: Double) in
        view.cornerRadius = radius
      }
      Prop("enabled") { (view: AppleSignInButton, enabled: Bool) in view.enabled = enabled }
    }
  }
}
