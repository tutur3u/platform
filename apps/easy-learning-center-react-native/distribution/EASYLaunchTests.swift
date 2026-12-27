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
    func checkVisible(_ control: XCUIElement, timeout: TimeInterval) {
      XCTAssertTrue(app.wait(for: .runningForeground, timeout: timeout))
      XCTAssertTrue(control.waitForExistence(timeout: timeout))
      XCTAssertTrue(control.wait(for: \.isHittable, toEqual: true, timeout: timeout))
      XCTAssertTrue(app.frame.intersects(control.frame))
      XCTAssertEqual(app.state, .runningForeground)
    }
    func checkFamily() {
      checkVisible(screen(), timeout: 15)
      #if EASY_DEMO
      XCTAssertTrue(screen().label.contains("Sam"))
      #endif
    }
    checkVisible(entry(), timeout: 30)
    #if EASY_DEMO
    entry().tap()
    checkFamily()
    #endif
    let until = ProcessInfo.processInfo.systemUptime + 15
    repeat {
      XCTAssertEqual(app.state, .runningForeground)
      checkVisible(screen(), timeout: 3)
    } while ProcessInfo.processInfo.systemUptime < until
    XCTAssertEqual(app.state, .runningForeground)
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
    app.activate()
    checkFamily()
    app.terminate()
    app.launch()
    checkVisible(entry(), timeout: 30)
  }
}
