import CryptoKit
import Darwin
import Foundation
import Security

private enum Failure: Error { case invalid }

private func number(_ value: UInt32) -> Data {
    var network = value.bigEndian
    return withUnsafeBytes(of: &network) { Data($0) }
}

private func field(_ bytes: Data) -> Data {
    number(UInt32(bytes.count)) + bytes
}

// Wire format only. The two independent seeds are created by SecRandom.
// An OpenSSH envelope exists only for the requested reader call.
private func deploy(_ key: Curve25519.Signing.PrivateKey, secret: Bool) throws -> Data {
    let publicBytes = key.publicKey.rawRepresentation
    let blob = field(Data("ssh-ed25519".utf8)) + field(publicBytes)
    if !secret {
        return Data("ssh-ed25519 ".utf8) + blob.base64EncodedData()
    }
    var check = [UInt8](repeating: 0, count: 4)
    guard SecRandomCopyBytes(kSecRandomDefault, 4, &check) == errSecSuccess else {
        throw Failure.invalid
    }
    var block = Data(check + check)
    block += blob
    block += field(key.rawRepresentation + publicBytes)
    block += field(Data())
    var pad: UInt8 = 1
    while block.count % 8 != 0 {
        block.append(pad)
        pad += 1
    }
    var body = Data("openssh-key-v1".utf8)
    body.append(0)
    body += field(Data("none".utf8))
    body += field(Data("none".utf8))
    body += field(Data())
    body += number(1)
    body += field(blob)
    body += field(block)
    defer {
        block.resetBytes(in: 0..<block.count)
        body.resetBytes(in: 0..<body.count)
    }
    let label = "OPENSSH PRIVATE KEY"
    var envelope = Data("-----BEGIN \(label)-----\n".utf8)
    envelope += body.base64EncodedData(options: [.lineLength64Characters, .endLineWithLineFeed])
    envelope += Data("\n-----END \(label)-----\n".utf8)
    defer { envelope.resetBytes(in: 0..<envelope.count) }
    return envelope.base64EncodedData()
}

// Native age v1 uses Bech32 for its X25519 public and private wire formats.
// Only the mnemonic encoding is implemented here. CryptoKit creates both keys.
private func bech32(_ prefix: String, _ raw: Data) throws -> String {
    guard raw.count == 32 else { throw Failure.invalid }
    let alphabet = Array("qpzry9x8gf2tvdw0s3jn54khce6mua7l".utf8)
    var words = [UInt8]()
    var buffer: UInt32 = 0
    var bits = 0
    for byte in raw {
        buffer = ((buffer << 8) | UInt32(byte)) & 0xfff
        bits += 8
        while bits >= 5 {
            bits -= 5
            words.append(UInt8((buffer >> bits) & 31))
        }
    }
    if bits > 0 { words.append(UInt8((buffer << (5 - bits)) & 31)) }
    var polymod: UInt32 = 1
    let generators: [UInt32] = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
    func add(_ word: UInt8) {
        let top = polymod >> 25
        polymod = ((polymod & 0x1ffffff) << 5) ^ UInt32(word)
        for bit in 0..<5 where (top >> bit) & 1 != 0 { polymod ^= generators[bit] }
    }
    for byte in prefix.utf8 { add(byte >> 5) }
    add(0)
    for byte in prefix.utf8 { add(byte & 31) }
    for word in words { add(word) }
    for _ in 0..<6 { add(0) }
    polymod ^= 1
    for position in (0..<6).reversed() {
        words.append(UInt8((polymod >> (position * 5)) & 31))
    }
    return prefix + "1" + String(decoding: words.map { alphabet[Int($0)] }, as: UTF8.self)
}

// Modes 0 and 1 export the two public strings. Modes 2 and 3 are private.
// Mode 4 derives a public binding for the exact versioned Keychain record.
@_cdecl("deviceFormat")
public func deviceFormat(
    _ mode: Int32,
    _ pair: UnsafePointer<UInt8>,
    _ count: Int,
    _ output: UnsafeMutablePointer<UInt8>,
    _ capacity: Int
) -> Int {
    guard count == 64, capacity > 0 else { return 0 }
    do {
        var left = Data(bytes: pair, count: 32)
        var right = Data(bytes: pair.advanced(by: 32), count: 32)
        defer {
            left.resetBytes(in: 0..<left.count)
            right.resetBytes(in: 0..<right.count)
        }
        guard left != right else { return 0 }
        let ssh = try Curve25519.Signing.PrivateKey(rawRepresentation: left)
        let age = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: right)
        var value: Data
        switch mode {
        case 0, 2:
            value = try deploy(ssh, secret: mode == 2)
        case 1:
            value = Data(try bech32("age", age.publicKey.rawRepresentation).utf8)
        case 3:
            let line = try bech32("age-secret-key-", age.rawRepresentation)
            value = Data(line.uppercased().utf8)
        case 4:
            value = ssh.publicKey.rawRepresentation + age.publicKey.rawRepresentation
        default:
            return 0
        }
        defer { value.resetBytes(in: 0..<value.count) }
        guard value.count <= capacity else { return 0 }
        value.copyBytes(to: output, count: value.count)
        return value.count
    } catch {
        return 0
    }
}
