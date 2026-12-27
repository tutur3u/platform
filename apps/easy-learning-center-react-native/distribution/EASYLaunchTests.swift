import XCTest

final class EASYLaunchTests: XCTestCase {
  func testReleaseLaunch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()

    // Resolve a fresh query after idle and background transitions.
    func entry() -> XCUIElement {
    #if EASY_DEMO
      app.buttons.matching(identifier: "demoEnter").firstMatch
    #else
      app.descendants(matching: .any).matching(identifier: "submitButton").firstMatch
    #endif
    }
    func screen() -> XCUIElement {
    #if EASY_DEMO
      app.buttons.matching(identifier: "childSwitcher").firstMatch
    #else
      entry()
    #endif
    }
    #if EASY_DEMO
    XCTAssertTrue(entry().waitForExistence(timeout: 30), "The demo landing screen did not open")
    entry().tap()
    XCTAssertTrue(screen().waitForExistence(timeout: 15))
    XCTAssertTrue(screen().label.contains("Sam"))
    #else
    XCTAssertTrue(entry().waitForExistence(timeout: 30), "Sign-in did not open")
    #endif
    for _ in 0..<60 {
      Thread.sleep(forTimeInterval: 1)
      XCTAssertEqual(app.state, .runningForeground)
    }
    XCTAssertTrue(screen().waitForExistence(timeout: 15), "Screen missing after a minute in foreground")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
    app.activate()
    XCTAssertTrue(screen().waitForExistence(timeout: 15))
    app.terminate()
    app.launch()
    XCTAssertTrue(entry().waitForExistence(timeout: 30))
  }
}
