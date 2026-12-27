import XCTest

final class EASYLaunchTests: XCTestCase {
  func testReleaseLaunch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()

    let controls = app.descendants(matching: .any)
    #if EASY_DEMO
    let entry = app.buttons["Explore sample family"]
    XCTAssertTrue(entry.waitForExistence(timeout: 30), "The demo landing screen did not open")
    entry.tap()
    let screen = controls["childSwitcher"]
    XCTAssertTrue(screen.waitForExistence(timeout: 15))
    XCTAssertTrue(screen.label.contains("Sam"))
    #else
    let entry = controls["submitButton"]
    XCTAssertTrue(entry.waitForExistence(timeout: 30), "Sign-in did not open")
    let screen = entry
    #endif
    for _ in 0..<60 {
      Thread.sleep(forTimeInterval: 1)
      XCTAssertEqual(app.state, .runningForeground)
    }
    XCTAssertTrue(screen.exists)
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
    app.activate()
    XCTAssertTrue(screen.waitForExistence(timeout: 15))
    app.terminate()
    app.launch()
    XCTAssertTrue(entry.waitForExistence(timeout: 30))
  }
}
