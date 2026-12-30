import Foundation

/// The end of one attempt. It carries no text of a library, because that can
/// name the account.
enum SignInOutcome {
  case token(idToken: String, accessToken: String?, fullName: String?)
  case cancelled
  case offline
  case unavailable
  case failed

  var dictionary: [String: String] {
    switch self {
    case .token(let idToken, let accessToken, let fullName):
      var values = ["outcome": "token", "idToken": idToken]
      values["accessToken"] = accessToken
      values["fullName"] = fullName
      return values
    case .cancelled: return ["outcome": "cancelled"]
    case .offline: return ["outcome": "offline"]
    case .unavailable: return ["outcome": "unavailable"]
    case .failed: return ["outcome": "failed"]
    }
  }

  /// Offline when a network error is anywhere below `error`.
  static func failure(_ error: Error?) -> SignInOutcome {
    var current = error as NSError?
    for _ in 0..<8 {
      guard let found = current else { break }
      // AppAuth reports its own code for a request that did not get through.
      if found.domain == NSURLErrorDomain
        || (found.domain == "org.openid.appauth.general" && found.code == -5) {
        return .offline
      }
      current = found.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    return .failed
  }
}
