// Keeps the key that signs the offers of Tuturuuu (Dev), and signs with it only
// for an app that is really Dev. The key never leaves this program.
//
//   signer make N          makes key N once, and prints its public half
//   signer public N        prints the public half
//   signer sign N APP      reads the record from standard input, writes 64 bytes
//   signer remove N PRINT  deletes key N, if its public half has this SHA-256
//
// N is 1, 2, 3 and so on. A second key is made only to replace the first one.
// It is signed with the certificate of Dev. macOS gives the key only to the
// program that made it, so no other program can read it without asking the
// person. This one never lets macOS ask: it fails instead.
import CryptoKit
import Foundation
import Security

let id = "com.tuturuuu.desktop.dev"
let team = "8H6TTBD6T8"
let longest = 24 * 3_600_000
let purpose = Data("tuturuuu update offer 1\n".utf8)
func item(_ number: Int) -> [CFString: Any] {
  [
    kSecClass: kSecClassGenericPassword,
    kSecAttrService: "Tuturuuu Dev update offers",
    kSecAttrAccount: "offer key \(number)",
  ]
}

func stop(_ why: String) -> Never {
  FileHandle.standardError.write(Data("signer: \(why)\n".utf8))
  exit(1)
}
func number(_ text: String) -> Int {
  guard let number = Int(text), (1...999).contains(number),
    String(number) == text
  else { stop("\(text) is not the number of a key") }
  return number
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

func key(_ number: Int) -> Curve25519.Signing.PrivateKey {
  var query = item(number)
  query[kSecReturnData] = true
  var found: CFTypeRef?
  must(SecItemCopyMatching(query as CFDictionary, &found), "no key \(number) to use")
  guard let data = found as? Data,
    let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: data)
  else { stop("key \(number) can't be read") }
  return key
}
/// What a person compares before a key is deleted.
func fingerprint(_ key: Curve25519.Signing.PublicKey) -> String {
  SHA256.hash(data: Data((pem(key) + "\n").utf8))
    .map { String(format: "%02x", $0) }.joined()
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
case ("make", 2):
  let n = number(arguments[1])
  _ = own()
  // It is new or nothing: an earlier key is never replaced.
  let fresh = Curve25519.Signing.PrivateKey()
  var new = item(n)
  new[kSecValueData] = fresh.rawRepresentation
  new[kSecAttrLabel] = "Tuturuuu Dev update offers"
  must(SecItemAdd(new as CFDictionary, nil), "key \(n) was not made")
  print(pem(key(n).publicKey))
case ("public", 2):
  print(pem(key(number(arguments[1])).publicKey))
case ("sign", 3):
  let n = number(arguments[1])
  let record = FileHandle.standardInput.readDataToEndOfFile()
  checkRecord(record, URL(fileURLWithPath: arguments[2]))
  guard let signature = try? key(n).signature(for: purpose + record) else {
    stop("not signed")
  }
  FileHandle.standardOutput.write(signature)
case ("remove", 3):
  let n = number(arguments[1])
  _ = own()
  // The number alone could be a slip, and a deleted key never comes back.
  if fingerprint(key(n).publicKey) != arguments[2] { stop("another key") }
  must(SecItemDelete(item(n) as CFDictionary), "key \(n) was not deleted")
  print("key \(n) deleted")
default:
  stop("make N, public N, sign N APP, or remove N PRINT")
}
