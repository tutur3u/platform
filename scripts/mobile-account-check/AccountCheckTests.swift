import XCTest

/// Uses the app as two people would, one after the other, and sends what the
/// screen showed to the stand-in server. judge.mjs decides what it means.
final class AccountCheckTests: XCTestCase {
  struct Reading: Encodable {
    let at: Double
    let text: String
  }

  let app = XCUIApplication()
  var readings: [String: [Reading]] = [:]

  // Runs after a failure as well, unlike the rest of the test.
  override func tearDown() {
    report("readings", try? JSONEncoder().encode(readings))
  }

  func testTwoPeople() throws {
    continueAfterFailure = false
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    report("first")
    app.launch()
    signIn("zebra@example.invalid")
    // The second person has to come within a minute.
    readUntilSettled("first", seconds: 2)

    press("openAccount")
    press("signOutItem")
    press("confirmSignOut")
    XCTAssertTrue(element("emailField").waitForExistence(timeout: 30))
    report("second")
    signIn("mountain@example.invalid")
    readUntilSettled("second")

    app.terminate()
    app.launch()
    readUntilSettled("restart")
    report("done")
  }

  func element(_ id: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  /// iOS may offer to save the made-up password on top of the app.
  func closePasswordOffer() {
    for owner in [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
      let button = owner.buttons["Not Now"].firstMatch
      if button.exists { button.tap() }
    }
  }

  func press(_ id: String) {
    let target = element(id)
    // Waiting takes at least a second, even for something that is there.
    XCTAssertTrue(target.exists || target.waitForExistence(timeout: 60), "\(id) is missing")
    if !target.isHittable { closePasswordOffer() }
    if !target.isHittable { app.swipeUp() }
    target.tap()
  }

  func type(_ text: String, into id: String) {
    press(id)
    let field = element(id)
    let keyboard = app.keyboards.firstMatch
    _ = keyboard.exists || keyboard.waitForExistence(timeout: 10)
    // The simulator can lose letters while its keyboard opens. A password
    // field shows one dot for each letter.
    for _ in 1...3 {
      field.typeText(text)
      let shown = field.value as? String ?? ""
      if shown == text || (id == "passwordField" && shown.count == text.count) { return }
      print("\(id) shows \(shown.count) of \(text.count) letters; type again")
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: shown.count))
    }
    XCTFail("\(id) did not take the text")
  }

  func signIn(_ email: String) {
    type(email, into: "emailField")
    type("not-a-real-password", into: "passwordField")
    press("signInButton")
  }

  func read(_ phase: String) -> String {
    func texts(_ node: XCUIElementSnapshot) -> [String] {
      [node.label, node.title, node.value as? String ?? "", node.placeholderValue ?? ""]
        .filter { !$0.isEmpty } + node.children.flatMap(texts)
    }
    guard let snapshot = try? app.snapshot() else { return "" }
    let text = texts(snapshot).joined(separator: "\n")
    readings[phase, default: []].append(
      Reading(at: Date().timeIntervalSince1970 * 1000, text: text))
    return text
  }

  /// Reads several times a second until a list shows, whoever it belongs to,
  /// and for some more seconds. iOS's offer to save the password hides the app
  /// from the test, so it is closed as soon as it appears.
  func readUntilSettled(_ phase: String, seconds: TimeInterval = 5) {
    let limit = Date().addingTimeInterval(90)
    var settled: Date?
    while Date() < settled ?? limit {
      let text = read(phase)
      if text.contains("Save Password?") {
        closePasswordOffer()
      } else if settled == nil, text.contains("Zebra plan") || text.contains("Mountain plan") {
        settled = Date().addingTimeInterval(seconds)
      }
      Thread.sleep(forTimeInterval: 0.1)
    }
    if settled == nil { XCTFail("No list appeared (\(phase))") }
  }

  /// Waits for the answer, so a recording runs before the test goes on.
  func report(_ step: String, _ body: Data? = nil) {
    var request = URLRequest(url: URL(string: "http://localhost:8787/check/\(step)")!)
    request.httpMethod = "POST"
    request.httpBody = body ?? Data()
    request.timeoutInterval = 150
    let answered = DispatchSemaphore(value: 0)
    var status = 0
    URLSession.shared.dataTask(with: request) { _, response, _ in
      status = (response as? HTTPURLResponse)?.statusCode ?? 0
      answered.signal()
    }.resume()
    answered.wait()
    XCTAssertEqual(status, 204, "The server did not take \(step)")
  }
}
