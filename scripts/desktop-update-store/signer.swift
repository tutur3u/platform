// Keeps the key that signs the offers of Tuturuuu (Dev), and signs with it only
// for an app that is really Dev. The key never leaves this program.
//
//   signer make          makes the key once, and prints its public half
//   signer public        prints the public half
//   signer sign APP      reads the record from standard input, writes 64 bytes
//
// It is signed with the certificate of Dev. macOS gives the key only to the
// program that made it, so no other program can read it without asking the
// person. This one never lets macOS ask: it fails instead.
import CryptoKit
import Foundation
import Security

let id = "com.tuturuuu.desktop.dev"
let team = "8H6TTBD6T8"
let longest = 7 * 24 * 3_600_000
let purpose = Data("tuturuuu update offer 1\n".utf8)
let item: [CFString: Any] = [
  kSecClass: kSecClassGenericPassword,
  kSecAttrService: "Tuturuuu Dev update offers",
  kSecAttrAccount: "offer key 1",
]

func stop(_ why: String) -> Never {
  FileHandle.standardError.write(Data("signer: \(why)\n".utf8))
  exit(1)
}
func must(_ status: OSStatus, _ why: String) {
  if status != errSecSuccess { stop("\(why) (\(status))") }
}

func information(_ code: SecStaticCode) -> [CFString: Any] {
  var found: CFDictionary?
  must(
    SecCodeCopySigningInformation(
      code, SecCSFlags(rawValue: kSecCSSigningInformation), &found),
    "no signature to read")
  return found as? [CFString: Any] ?? [:]
}
func certificate(_ code: SecStaticCode) -> Data {
  let chain = information(code)[kSecCodeInfoCertificates] as? [SecCertificate]
  guard let leaf = chain?.first else { stop("no certificate") }
  return SecCertificateCopyData(leaf) as Data
}
func check(_ code: SecStaticCode, _ name: String) {
  let text =
    "anchor apple generic and identifier \"\(name)\""
    + " and certificate leaf[subject.OU] = \"\(team)\""
  var rule: SecRequirement?
  must(SecRequirementCreateWithString(text as CFString, [], &rule), "no rule")
  let flags = SecCSFlags(
    rawValue: kSecCSStrictValidate | kSecCSCheckNestedCode
      | kSecCSCheckAllArchitectures)
  must(SecStaticCodeCheckValidity(code, flags, rule), "not \(name)")
}

/// This program as it lies on the disk. An unsigned copy gets no further.
func own() -> SecStaticCode {
  var me: SecCode?
  var code: SecStaticCode?
  must(SecCodeCopySelf([], &me), "no identity")
  must(SecCodeCopyStaticCode(me!, [], &code), "no identity")
  check(code!, id + ".offer-signer")
  return code!
}

func key() -> Curve25519.Signing.PrivateKey {
  var query = item
  query[kSecReturnData] = true
  var found: CFTypeRef?
  must(SecItemCopyMatching(query as CFDictionary, &found), "no key to use")
  guard let data = found as? Data,
    let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: data)
  else { stop("the key can't be read") }
  return key
}
func pem(_ key: Curve25519.Signing.PublicKey) -> String {
  // The fixed beginning of every Ed25519 public key in this form.
  let head = Data([
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
  ])
  let body = (head + key.rawRepresentation).base64EncodedString()
  return "-----BEGIN PUBLIC KEY-----\n\(body)\n-----END PUBLIC KEY-----"
}

/// The record has to speak of exactly this app, and of nothing but Dev.
func checkRecord(_ record: Data, _ app: URL) {
  guard record.count <= 4032,
    let said = try? JSONSerialization.jsonObject(with: record)
      as? [String: Any],
    let issued = said["issued"] as? Int, let expires = said["expires"] as? Int
  else { stop("no record") }
  var code: SecStaticCode?
  must(SecStaticCodeCreateWithPath(app as CFURL, [], &code), "no app")
  check(code!, id)
  if certificate(code!) != certificate(own()) { stop("another certificate") }
  let facts = information(code!)
  let info = facts[kSecCodeInfoPList] as? [String: Any]
  let hash = (facts[kSecCodeInfoUnique] as? Data)?
    .map { String(format: "%02x", $0) }.joined()
  let now = Int(Date().timeIntervalSince1970 * 1000)
  guard said["channel"] as? String == "dev", said["app"] as? String == id,
    let build = info?["TuturuuuBuild"] as? String,
    said["build"] as? String == build,
    let hash, said["cdHash"] as? String == hash,
    abs(now - issued) <= 600_000, expires > issued,
    expires - issued <= longest
  else { stop("the record doesn't fit this app") }
}

// Without this, macOS could open a window and ask the person for a password.
must(SecKeychainSetUserInteractionAllowed(false), "can't forbid questions")
let arguments = Array(CommandLine.arguments.dropFirst())
switch (arguments.first, arguments.count) {
case ("make", 1):
  _ = own()
  // It is new or nothing: an earlier key is never replaced.
  let fresh = Curve25519.Signing.PrivateKey()
  var new = item
  new[kSecValueData] = fresh.rawRepresentation
  new[kSecAttrLabel] = "Tuturuuu Dev update offers"
  must(SecItemAdd(new as CFDictionary, nil), "the key was not made")
  print(pem(key().publicKey))
case ("public", 1):
  print(pem(key().publicKey))
case ("sign", 2):
  let record = FileHandle.standardInput.readDataToEndOfFile()
  checkRecord(record, URL(fileURLWithPath: arguments[1]))
  guard let signature = try? key().signature(for: purpose + record) else {
    stop("not signed")
  }
  FileHandle.standardOutput.write(signature)
default:
  stop("make, public, or sign APP")
}
