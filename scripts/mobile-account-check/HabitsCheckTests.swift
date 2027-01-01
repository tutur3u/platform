import XCTest

/// Logs on a habit as a person with two devices would. The stand-in server is
/// also the second device; habits-server.mjs says what it must see.
final class HabitsCheckTests: AccountCheckTests {
  func testHabits() throws {
    start()
    openHabits()
    sees("0 / 20 glasses")
    bothWays("own")

    report("network", "offline")
    press("habit-add-water-own")
    sees("4 / 20 glasses")
    sees("1 entry is saved on this phone, not sent yet")
    secondLogs("own", 2)
    app.terminate()
    app.launch()
    press("tab-apps")
    wait(3)
    secondSees("own", total: 5, count: 3)
    report("network", "online")
    comeBack()
    openHabits()
    sees("6 / 20 glasses")
    isGone("not sent yet")
    secondSees("own", total: 6, count: 4)

    report("network", "lossy")
    press("habit-add-water-own")
    sees("not sent yet")
    wait(3)
    app.terminate()
    report("network", "online")
    app.launch()
    openHabits()
    // The list comes after what was waiting. The second device is asked before
    // the phone's total, so that it is the one that notices a wrong server.
    sees("/ 20 glasses")
    isGone("not sent yet")
    report("repeated")
    secondSees("own", total: 7, count: 5)
    sees("7 / 20 glasses")
    press("habit-undo-water-own")
    sees("6 / 20 glasses")
    secondSees("own", total: 6, count: 4)

    // Undone offline while nobody knew that the server already had it.
    report("network", "lossy")
    press("habit-add-water-own")
    sees("not sent yet")
    wait(3)
    secondSees("own", total: 7, count: 5)
    report("network", "offline")
    press("habit-undo-water-own")
    sees("1 entry is taken back on this phone")
    app.terminate()
    report("network", "online")
    app.launch()
    openHabits()
    sees("6 / 20 glasses")
    isGone("taken back on this phone")
    secondSees("own", total: 6, count: 4)

    choose("team")
    sees("Shared habits: everyone in this workspace")
    sees("0 / 20 glasses")
    bothWays("team")

    choose("left")
    sees("You do not have permission to view this section.")
    isGone("/ 20 glasses")
    choose("old")
    sees("Habits are not turned on for this workspace")
    isGone("/ 20 glasses")
    report("done")
  }

  /// Pictures of the screens, for a person to look at.
  func testLook() throws {
    start()
    openHabits()
    sees("750 ml / 2 L")
    sees("Level ")
    picture("habits")
    press("habits-garden")
    sees("Each habit is a plant")
    picture("garden")
    press("habits-garden")
    press("habits-day-previous")
    sees("filling in an earlier day")
    picture("earlier-day")
    press("habits-day-today")
    if UIDevice.current.userInterfaceIdiom == .pad {
      let garden = try gardenOfMood()
      for _ in 1...10 { moodAndBack(garden) }
    }
    press("habit-mood-show-mood", until: "habits-mood-4")
    picture("mood")
    press("habits-mood-4")
    sees("Completed today · 2")
    app.swipeUp()
    press("habits-completed")
    picture("completed")

    press("habit-open-show-water")
    wait(2)
    picture("habit")
    app.buttons["Back"].firstMatch.tap()
    press("tab-apps", until: "apps-search")
    picture("apps")
    type("hab", into: "apps-search")
    wait(1)
    picture("apps-one-row")
    press("switchWorkspace", until: "workspace-row-own")
    picture("workspaces")
    press("workspace-row-own", until: "switchWorkspace")

    report("appearance", "dark")
    app.terminate()
    app.launch()
    openHabits()
    sees("750 ml / 2 L")
    sees("Level ")
    picture("habits-dark")
    press("tab-apps", until: "apps-search")
    picture("apps-dark")
    XCUIDevice.shared.orientation = .landscapeLeft
    wait(3)
    picture("apps-dark-turned")
    openHabits()
    sees("750 ml / 2 L")
    wait(2)
    picture("habits-dark-turned")
    XCUIDevice.shared.orientation = .portrait
    report("done")
  }

  func start() {
    continueAfterFailure = false
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    report("start")
    app.launch()
    signIn("zebra@example.invalid")
    // The offer to save the password comes late and would take a tap.
    wait(8)
  }

  func picture(_ name: String) {
    wait(1.5)
    report("picture", name)
  }

  /// A finished habit leaves the list, and comes back when it is undone. A
  /// fault in that transition may not show every time.
  func moodAndBack(_ garden: GardenOfMood) {
    press("habit-mood-show-mood", until: "habits-mood-4")
    press("habits-mood-4")
    seesAlive("Completed today · 2", "2 of 5 done today", garden.after)
    isGone("Mood, ")
    press("habits-completed", until: "habit-undo-show-mood")
    pressWhenEnabled("habit-undo-show-mood")
    seesAlive(
      "Completed today · 1", "1 of 5 done today", garden.before,
      "Mood, No check-in yet")
    press("habits-completed")
    isGone("Read ten pages")
  }

  /// What the garden says without and with today's mood. It depends on the
  /// weekday, so show-habits.mjs works it out for the days it made up.
  struct GardenOfMood: Decodable {
    let before: String
    let after: String
  }

  func gardenOfMood() throws -> GardenOfMood {
    let url = URL(string: "http://localhost:8787/check-garden")!
    let answered = DispatchSemaphore(value: 0)
    var body: Data?
    URLSession.shared.dataTask(with: url) { data, _, _ in
      body = data
      answered.signal()
    }.resume()
    answered.wait()
    let garden = try JSONDecoder().decode(
      GardenOfMood.self, from: XCTUnwrap(body, "The server did not answer"))
    XCTAssertNotEqual(garden.before, garden.after)
    return garden
  }

  func seesAlive(_ texts: String...) {
    for text in texts { sees(text) }
    XCTAssertEqual(app.state, .runningForeground, "The app is not open any more")
  }

  /// A habit that is being saved takes no other tap.
  func pressWhenEnabled(_ id: String) {
    let target = element(id)
    let limit = Date().addingTimeInterval(60)
    while Date() < limit, !(target.exists && target.isEnabled) {
      Thread.sleep(forTimeInterval: 0.1)
    }
    press(id)
  }

  /// One entry from here, and two more from the second device.
  func bothWays(_ workspace: String) {
    press("habit-add-water-\(workspace)")
    sees("1 / 20 glasses")
    isGone("not sent yet")
    secondSees(workspace, total: 1, count: 1)
    secondLogs(workspace, 2)
    comeBack()
    sees("3 / 20 glasses")
  }

  /// A tablet lists every app beside the page.
  func openHabits() {
    wait(1)
    if element("side-bar").exists {
      press("tab-habits", until: "habits-create")
    } else {
      press("tab-apps", until: "app-item-category-work-habits")
      press("app-item-category-work-habits", until: "habits-create")
    }
  }

  func choose(_ workspace: String) {
    press("switchWorkspace", until: "workspace-row-\(workspace)")
    press("workspace-row-\(workspace)", until: "switchWorkspace")
  }

  /// A return to the front reads everything again.
  func comeBack() {
    XCUIDevice.shared.press(.home)
    wait(2)
    app.activate()
  }

  func secondLogs(_ workspace: String, _ value: Int) {
    report("second-logs", "{\"ws\":\"\(workspace)\",\"value\":\(value)}")
  }

  func secondSees(_ workspace: String, total: Int, count: Int) {
    report(
      "second-sees", "{\"ws\":\"\(workspace)\",\"total\":\(total),\"count\":\(count)}")
  }

  @nonobjc func report(_ step: String, _ text: String) {
    report(step, Data(text.utf8))
  }

  func sees(_ text: String) {
    waitUntil("\(text) did not appear") { $0.contains(text) }
  }

  func isGone(_ text: String) {
    waitUntil("\(text) stayed") { !$0.isEmpty && !$0.contains(text) }
  }

  func waitUntil(_ problem: String, _ right: (String) -> Bool) {
    let limit = Date().addingTimeInterval(60)
    var last = ""
    while Date() < limit {
      closePasswordOffer()
      last = read("habits")
      if right(last) { return }
      Thread.sleep(forTimeInterval: 0.3)
    }
    XCTFail("\(problem). The screen showed:\n\(last)")
  }

  func wait(_ seconds: TimeInterval) {
    let limit = Date().addingTimeInterval(seconds)
    while Date() < limit {
      closePasswordOffer()
      Thread.sleep(forTimeInterval: 0.5)
    }
  }
}
