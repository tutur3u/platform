// Standalone hosted rehearsal only. No Desktop code, accounts or production database.
import AppKit
import CryptoKit
import Darwin

let environment = ProcessInfo.processInfo.environment
let root = FileManager.default.currentDirectoryPath
guard environment["DISPOSABLE_PLANNER"] == "1", geteuid() != 0,
      root.hasSuffix("/continuity"), environment["HOME"] == root + "/profile",
      environment["CFFIXED_USER_HOME"] == environment["HOME"],
      let build = Bundle.main.object(forInfoDictionaryKey: "TuturuuuBuild") as? String,
      ["900001","900002"].contains(build) else { exit(64) }
let profile = URL(fileURLWithPath: root + "/profile")
let chain = profile.appendingPathComponent("Library/Keychains/continuity.keychain-db")
let store = profile.appendingPathComponent("Library/Application Support/Tuturuuu Canary/This Mac")
let current = store.appendingPathComponent("current")
let files = FileManager.default
guard files.fileExists(atPath: chain.path),
      chain.resolvingSymlinksInPath().path == chain.path else { exit(65) }

// The command path and keychain are explicit. Only a disposable random key goes here.
func keychain(_ operation: String, _ options: [String]) -> String {
    let task = Process()
    let output = Pipe()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/security")
    task.arguments = [operation, "-s", "Tuturuuu Canary Safe Storage",
                      "-a", "fixture.invalid"] + options + [chain.path]
    task.standardOutput = output
    task.standardError = FileHandle.nullDevice
    do { try task.run() } catch { exit(66) }
    task.waitUntilExit()
    guard task.terminationStatus == 0 else { exit(67) }
    return String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
}
func key() -> SymmetricKey {
    guard let bytes = Data(base64Encoded: keychain("find-generic-password", ["-w"])),
          bytes.count == 32 else { exit(68) }
    return SymmetricKey(data: bytes)
}
func folder(_ id: String) -> URL {
    guard UUID(uuidString: id) != nil else { exit(69) }
    return store.appendingPathComponent("places/" + id)
}
func save(_ marker: String) throws {
    guard build == "900001", !files.fileExists(atPath: store.path),
          marker.range(of: #"\AApricot [a-f0-9]{16}\z"#, options: .regularExpression) != nil
    else { exit(70) }
    let id = UUID().uuidString.lowercased()
    let place = folder(id)
    try files.createDirectory(at: place, withIntermediateDirectories: true)
    let password = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0).base64EncodedString() }
    _ = keychain("add-generic-password", ["-w", password])
    let record = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    let wrapped = try AES.GCM.seal(record, using: key())
    let task = try AES.GCM.seal(Data(marker.utf8), using: SymmetricKey(data: record))
    guard let envelope = wrapped.combined, let ciphertext = task.combined else { exit(71) }
    try envelope.write(to: place.appendingPathComponent("mac.key"), options: .withoutOverwriting)
    try ciphertext.write(to: place.appendingPathComponent("mac.db"), options: .withoutOverwriting)
    try Data(id.utf8).write(to: current, options: .withoutOverwriting)
}
func readTask() throws -> String {
    let place = folder(try String(contentsOf: current, encoding: .utf8))
    func open(_ name: String, _ secret: SymmetricKey) throws -> Data {
        let bytes = try Data(contentsOf: place.appendingPathComponent(name))
        return try AES.GCM.open(AES.GCM.SealedBox(combined: bytes), using: secret)
    }
    let record = try open("mac.key", key())
    return String(decoding: try open("mac.db", SymmetricKey(data: record)), as: UTF8.self)
}

final class Planner: NSObject {
    let field = NSTextField(frame: NSRect(x: 24,y: 108,width: 320,height: 28))
    let row = NSTextField(labelWithString: "")
    @objc func addTask(_ sender: NSButton) {
        do {
            try save(field.stringValue)
            field.stringValue = ""
            row.stringValue = try readTask()
        } catch { exit(72) }
    }
}
let app = NSApplication.shared
_ = app.setActivationPolicy(.regular)
let planner = Planner()
let window = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 460,height: 220),
                      styleMask: [.titled,.closable,.miniaturizable,.resizable],
                      backing: .buffered, defer: false)
window.title = "Disposable planner " + build
let heading = NSTextField(labelWithString: "All open tasks")
heading.frame = NSRect(x: 24,y: 158,width: 380,height: 24)
planner.field.placeholderString = "Add a task"
planner.field.setAccessibilityLabel("Add a task")
let submit = NSButton(title: "Add", target: planner, action: #selector(Planner.addTask(_:)))
submit.frame = NSRect(x: 350,y: 106,width: 86,height: 32)
planner.row.frame = NSRect(x: 24,y: 52,width: 390,height: 24)
if files.fileExists(atPath: store.path) {
    do { planner.row.stringValue = try readTask() } catch { exit(73) }
} else if build != "900001" { exit(74) }
for view in [heading, planner.field, submit, planner.row] as [NSView] {
    window.contentView?.addSubview(view)
}
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
app.run()
