import ExpoModulesCore
import GoogleSignIn

/// A company's device policy app returns to this app through Google's URL
/// scheme. Google's library ignores every URL that is not its own.
public final class ProviderSignInAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    GIDSignIn.sharedInstance.handle(url)
  }
}
