import CryptoKit
import Foundation
import Security

/// A single-use value that ties a provider's token to one sign-in attempt.
struct SignInNonce {
  /// Goes to the Tuturuuu server only.
  let raw: String
  /// SHA-256 of `raw` in lowercase hex. Goes to Google or Apple.
  let hash: String

  /// Nil when the system has no secure random bytes.
  init?() {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      return nil
    }
    raw = Data(bytes).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    hash = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
  }
}
