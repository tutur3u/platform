import AuthenticationServices
import UIKit

/// The system's own Sign in with Apple sheet. It keeps nothing in the app.
final class AppleSignInFlow: NSObject {
  private var controller: ASAuthorizationController?
  private var completion: ((SignInOutcome) -> Void)?
  private weak var window: UIWindow?

  /// `nonceHash` is the SHA-256 the ID token must carry. Call on the main thread.
  func start(
    nonceHash: String,
    window: UIWindow?,
    completion: @escaping (SignInOutcome) -> Void
  ) {
    guard let window else { return completion(.unavailable) }
    cancel()
    let request = ASAuthorizationAppleIDProvider().createRequest()
    request.requestedScopes = [.fullName, .email]
    request.nonce = nonceHash
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = self
    controller.presentationContextProvider = self
    self.window = window
    self.completion = completion
    self.controller = controller
    controller.performRequests()
  }

  func cancel() {
    controller?.cancel()
    finish(.cancelled)
  }

  private func finish(_ outcome: SignInOutcome) {
    let completion = self.completion
    self.completion = nil
    controller = nil
    completion?(outcome)
  }
}

extension AppleSignInFlow: ASAuthorizationControllerDelegate {
  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    // The answer of a cancelled request belongs to nobody.
    guard controller === self.controller else { return }
    guard
      let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
      let data = credential.identityToken,
      let idToken = String(data: data, encoding: .utf8)
    else { return finish(.failed) }
    // Apple gives the name with the first sign-in only.
    let name = [credential.fullName?.givenName, credential.fullName?.familyName]
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
      .joined(separator: " ")
    finish(.token(idToken: idToken, accessToken: nil, fullName: name.isEmpty ? nil : name))
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithError error: Error
  ) {
    guard controller === self.controller else { return }
    if (error as? ASAuthorizationError)?.code == .canceled {
      finish(.cancelled)
    } else {
      finish(.failure(error))
    }
  }
}

extension AppleSignInFlow: ASAuthorizationControllerPresentationContextProviding {
  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    window ?? ASPresentationAnchor()
  }
}
