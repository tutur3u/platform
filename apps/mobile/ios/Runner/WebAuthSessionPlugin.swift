import AuthenticationServices
import Flutter
import UIKit

/// Browser OAuth in ASWebAuthenticationSession. The sheet closes itself when
/// the provider redirects to the app's own callback scheme, so sign-in always
/// returns to the app. The callback URL goes back to Dart only; nothing about
/// it is logged.
final class WebAuthSessionPlugin: NSObject, FlutterPlugin,
  ASWebAuthenticationPresentationContextProviding
{
  private var session: ASWebAuthenticationSession?

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(
      name: "mobile/web_auth_session", binaryMessenger: registrar.messenger())
    registrar.addMethodCallDelegate(WebAuthSessionPlugin(), channel: channel)
  }

  private static func fail(_ result: FlutterResult, _ code: String) {
    result(FlutterError(code: code, message: "Browser sign-in unavailable", details: nil))
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "authenticate" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let args = call.arguments as? [String: Any],
      let raw = args["url"] as? String,
      let url = URL(string: raw),
      url.scheme == "https",
      let host = url.host, !host.isEmpty,
      host == args["allowedHost"] as? String,
      let scheme = args["callbackScheme"] as? String,
      let bundleId = Bundle.main.bundleIdentifier,
      scheme == bundleId
    else {
      Self.fail(result, "invalid_arguments")
      return
    }
    guard session == nil else {
      Self.fail(result, "in_progress")
      return
    }

    let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) {
      [weak self] callback, error in
      DispatchQueue.main.async {
        self?.session = nil
        if let callback, callback.scheme == scheme {
          result(callback.absoluteString)
        } else if let error = error as? ASWebAuthenticationSessionError,
          error.code == .canceledLogin
        {
          Self.fail(result, "canceled")
        } else {
          Self.fail(result, "failed")
        }
      }
    }
    session.presentationContextProvider = self
    session.prefersEphemeralWebBrowserSession = false
    self.session = session
    if !session.start() {
      self.session = nil
      Self.fail(result, "unavailable")
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first ?? ASPresentationAnchor()
  }
}
