import AppAuth
import GoogleSignIn
import UIKit

/// Google's own sign-in sheet. The library stores its session in the keychain
/// after each sign-in; it is removed before the answer is used.
final class GoogleSignInFlow {
  /// The library raises an exception, which ends the app, when the client ID
  /// or its URL scheme is missing.
  static func isAvailable(clientId: String) -> Bool {
    let suffix = ".apps.googleusercontent.com"
    guard !ProcessInfo.processInfo.isiOSAppOnMac, clientId.hasSuffix(suffix) else { return false }
    let scheme = "com.googleusercontent.apps." + clientId.dropLast(suffix.count)
    let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
    let schemes = (types ?? []).flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
    return schemes.contains(scheme)
  }

  /// `nonceHash` is the SHA-256 the ID token must carry. Call on the main thread.
  func start(
    clientId: String,
    serverClientId: String,
    nonceHash: String,
    presenting: UIViewController?,
    completion: @escaping (SignInOutcome) -> Void
  ) {
    guard Self.isAvailable(clientId: clientId), !serverClientId.isEmpty, let presenting else {
      return completion(.unavailable)
    }
    OIDURLSessionProvider.setSession(Self.privateSession)
    let google = GIDSignIn.sharedInstance
    // An earlier account must not be offered or reused.
    google.signOut()
    google.configuration = GIDConfiguration(clientID: clientId, serverClientID: serverClientId)
    google.signIn(withPresenting: presenting, hint: nil, additionalScopes: nil, nonce: nonceHash) {
      result, error in
      let idToken = result?.user.idToken?.tokenString
      let accessToken = result?.user.accessToken.tokenString
      google.signOut()
      if let idToken {
        completion(.token(idToken: idToken, accessToken: accessToken, fullName: nil))
      } else if let error = error as? GIDSignInError, error.code == .canceled {
        completion(.cancelled)
      } else {
        completion(.failure(error))
      }
    }
  }

  func signOut() {
    GIDSignIn.sharedInstance.signOut()
  }

  /// Token requests leave no cookie and no cached answer behind.
  private static let privateSession: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCredentialStorage = nil
    configuration.timeoutIntervalForRequest = 20
    return URLSession(configuration: configuration)
  }()
}
