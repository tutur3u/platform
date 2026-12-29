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

    press("openAccount", until: "signOutItem")
    press("signOutItem", until: "confirmSignOut")
    press("confirmSignOut", until: "emailField")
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

  /// iOS offers to save the made-up password at any time after a sign-in. The
  /// offer hides the app from the test and takes the next tap.
  func closePasswordOffer() {
    let button = app.buttons["Not Now"].firstMatch
    if button.exists { button.tap() }
  }

  /// Presses again while `next` is missing, because an offer that appears in
  /// that moment swallows the tap.
  func press(_ id: String, until next: String? = nil) {
    let target = element(id)
    let limit = Date().addingTimeInterval(60)
    while Date() < limit {
      closePasswordOffer()
      if let next, element(next).exists { return }
      if target.exists, target.isHittable {
        target.tap()
        guard let next else { return }
        let patience = Date().addingTimeInterval(3)
        while Date() < patience {
          if element(next).exists { return }
          Thread.sleep(forTimeInterval: 0.1)
        }
      }
      Thread.sleep(forTimeInterval: 0.1)
    }
    XCTFail("\(id) could not be pressed" + (next.map { ", or \($0) did not follow" } ?? ""))
  }

  func type(_ text: String, into id: String) {
    let field = element(id)
    let keyboard = app.keyboards.firstMatch
    // The simulator can lose letters while its keyboard opens. A password
    // field shows one dot for each letter.
    for _ in 1...3 {
      press(id)
      _ = keyboard.exists || keyboard.waitForExistence(timeout: 10)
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
  /// from the test, so it is closed whenever it appears.
  func readUntilSettled(_ phase: String, seconds: TimeInterval = 5) {
    let limit = Date().addingTimeInterval(90)
    var settled: Date?
    while Date() < settled ?? limit {
      let text = read(phase)
      if text.contains("Save Password?") {
        closePasswordOffer()
        // The last reading has to show the app again.
        if settled != nil { settled = Date().addingTimeInterval(seconds) }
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
