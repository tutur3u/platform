import XCTest

/// Follows the steps in steps.json next to this file, on whichever app that
/// file names. The test process can use the runner's own folders.
final class UpgradeTests: XCTestCase {
  struct Step: Decodable {
    let action: String
    let text: String
  }
  struct Plan: Decodable {
    let app: String
    let evidence: String
    let steps: [Step]
  }
  struct Failure: Error, CustomStringConvertible {
    let description: String
  }

  func testSteps() throws {
    // XCTest records a failed launch itself. Going on would count it as done.
    continueAfterFailure = false
    let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let progress = folder.appendingPathComponent("done.txt")
    let plan = try JSONDecoder().decode(
      Plan.self, from: Data(contentsOf: folder.appendingPathComponent("steps.json")))
    let app = XCUIApplication(bundleIdentifier: plan.app)
    // From here on the app may have been started.
    try "0".write(to: progress, atomically: true, encoding: .utf8)
    for (index, step) in plan.steps.enumerated() {
      do {
        try run(step, app, plan.evidence)
      } catch {
        save("failure-\(step.action)", app, plan.evidence)
        XCTFail("\(step.action) \(step.text): \(error)")
        return
      }
      try String(index + 1).write(to: progress, atomically: true, encoding: .utf8)
    }
  }

  private func run(_ step: Step, _ app: XCUIApplication, _ evidence: String) throws {
    switch step.action {
    case "launch":
      app.launch()
      if !app.wait(for: .runningForeground, timeout: 60) {
        throw Failure(description: "The app did not start")
      }
    case "wait":
      Thread.sleep(forTimeInterval: Double(step.text) ?? 1)
      closeSystemSheet()
    case "openEntries":
      try openEntries(step.text, app)
    case "tapTitle":
      try reach(first(app, title: step.text), app).tap()
    case "tapId":
      try reach(first(app, NSPredicate(format: "identifier == %@", step.text)), app).tap()
    case "typeTitle":
      try type(step.text, into: topTextField(app), app)
    case "expectId":
      try require(first(app, NSPredicate(format: "identifier == %@", step.text)), 120)
    case "absentId":
      try refute(first(app, NSPredicate(format: "identifier == %@", step.text)))
    case "absentTitle":
      try refute(first(app, title: step.text))
    case "expectText":
      let shown = NSPredicate(
        format: "label CONTAINS %@ AND elementType != %d AND elementType != %d", step.text,
        XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue)
      try require(first(app, shown), 60)
    case "save":
      // Elements are listed before the screen that holds them is drawn.
      Thread.sleep(forTimeInterval: 2)
      save(step.text, app, evidence)
    case "healthy":
      if app.state != .runningForeground { throw Failure(description: "The app is not running") }
    default:
      throw Failure(description: "Unknown step")
    }
  }

  private func first(_ app: XCUIApplication, _ predicate: NSPredicate) -> XCUIElement {
    app.descendants(matching: .any).matching(predicate).firstMatch
  }

  /// A list row's label starts with its title and continues on new lines.
  private func first(_ app: XCUIApplication, title: String) -> XCUIElement {
    first(app, NSPredicate(format: "label == %@ OR label BEGINSWITH %@", title, title + "\n"))
  }

  @discardableResult
  private func require(_ element: XCUIElement, _ seconds: Double) throws -> XCUIElement {
    let limit = Date().addingTimeInterval(seconds)
    // Waiting takes at least a second, even for something that is there.
    while !element.exists && !element.waitForExistence(timeout: 3) {
      if Date() > limit { throw Failure(description: "Did not appear within \(Int(seconds)) s") }
      closeSystemSheet()
    }
    return element
  }

  /// Flutter asks iOS for running downloads before it opens the entries. When
  /// iOS takes more than 5 s to answer, the app offers to try again. The summary
  /// lists every tap on that button.
  private func openEntries(_ title: String, _ app: XCUIApplication) throws {
    let row = first(app, title: title)
    let question = first(app, NSPredicate(format: "label BEGINSWITH 'Finish or cancel model'"))
    let retry = first(app, title: "Retry")
    let retries = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("retries.txt")
    for _ in 1...5 {
      let limit = Date().addingTimeInterval(180)
      while !row.exists && !question.exists {
        if Date() > limit { throw Failure(description: "Did not appear within 180 s") }
        Thread.sleep(forTimeInterval: 1)
        closeSystemSheet()
      }
      if row.exists { return }
      let taps = Int((try? String(contentsOf: retries, encoding: .utf8)) ?? "") ?? 0
      try String(taps + 1).write(to: retries, atomically: true, encoding: .utf8)
      if retry.exists { retry.tap() }
      Thread.sleep(forTimeInterval: 10)
    }
    try require(row, 10)
  }

  private func refute(_ element: XCUIElement) throws {
    if element.exists { throw Failure(description: "Is shown") }
  }

  /// A question from the system can cover the app and hide it from the test.
  /// Every answer here is a refusal, so the app gets nothing it did not have.
  private func closeSystemSheet() {
    let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    guard alert.exists else { return }
    print("A system question covers the app: \(alert.label)")
    let refusal = NSPredicate(format: "label BEGINSWITH 'Don' OR label IN {'Not Now', 'Cancel'}")
    let button = alert.buttons.matching(refusal).firstMatch
    if button.exists { button.tap() }
  }

  private func type(_ text: String, into field: XCUIElement, _ app: XCUIApplication) throws {
    field.tap()
    let keyboard = app.keyboards.firstMatch
    _ = keyboard.exists || keyboard.waitForExistence(timeout: 10)
    // The simulator can lose letters while its keyboard opens.
    for _ in 1...3 {
      let before = field.value as? String ?? ""
      field.typeText(text)
      let limit = Date().addingTimeInterval(5)
      while field.value as? String != text && Date() < limit {
        Thread.sleep(forTimeInterval: 0.5)
      }
      let shown = field.value as? String ?? ""
      if shown == text { return }
      print("The field shows \"\(shown)\" and showed \"\(before)\"; type again")
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: shown.count))
    }
    throw Failure(description: "The field did not take the text")
  }

  /// Waits for an element and scrolls down until it can be tapped.
  private func reach(_ element: XCUIElement, _ app: XCUIApplication) throws -> XCUIElement {
    try require(element, 180)
    if !element.isHittable { closeSystemSheet() }
    for _ in 0..<8 where !element.isHittable {
      app.swipeUp()
      Thread.sleep(forTimeInterval: 1)
    }
    if !element.isHittable { throw Failure(description: "Cannot be tapped") }
    return element
  }

  private func topTextField(_ app: XCUIApplication) throws -> XCUIElement {
    let kinds = NSPredicate(
      format: "elementType == %d OR elementType == %d",
      XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue)
    let fields = app.descendants(matching: .any).matching(kinds)
    try require(fields.firstMatch, 60)
    let visible = fields.allElementsBoundByIndex.filter { $0.isHittable }
    guard let top = visible.min(by: { $0.frame.minY < $1.frame.minY }) else {
      throw Failure(description: "No text field can be tapped")
    }
    return top
  }

  private func save(_ name: String, _ app: XCUIApplication, _ evidence: String) {
    let base = URL(fileURLWithPath: evidence).appendingPathComponent(name)
    try? XCUIScreen.main.screenshot().pngRepresentation.write(to: base.appendingPathExtension("png"))
    try? app.debugDescription.write(
      to: base.appendingPathExtension("txt"), atomically: true, encoding: .utf8)
  }
}
