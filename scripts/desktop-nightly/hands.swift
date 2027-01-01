// Reads and presses the windows of one app through macOS accessibility, as a
// screen reader would. It is compiled and used only on a hosted test Mac.
// hands trusted | hands type TEXT | hands key CODE | hands asks SERVICE
// hands PID wait SECONDS PATTERN | hands PID press PATTERN [bar]
// hands PID click PATTERN [left] | hands PID menu NAME...
// hands PID item NAME...
// hands PID composer SECONDS NAME VALUE | hands PID modelFocus
// hands PID close | hands key CODE cmd | hands prompts
// hands PID front | hands PID focus SECONDS PATTERN | hands PID on SECONDS PATTERN
// hands PID at PATTERN X Y | hands PID spot PART_OF_WIDTH PART_OF_HEIGHT
// hands PID last TEXT quit|kill MILLISECONDS
// hands PID only SECONDS THERE GONE | hands path
// hands PID top SECONDS PATTERN
// hands PID wide POINTS | hands PID scroll PATTERN
import AppKit
import ApplicationServices
import Network
import Security

let words = Array(CommandLine.arguments.dropFirst())
func end(_ line: String, _ code: Int32) -> Never { print(line); exit(code) }
func value(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var out: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &out) == .success ? out : nil
}
func names(_ e: AXUIElement) -> [String] {
  ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue"].compactMap { value(e, $0) as? String }.filter { !$0.isEmpty }
}
func kids(_ e: AXUIElement) -> [AXUIElement] { (value(e, "AXChildren") as? [AXUIElement]) ?? [] }
func all(_ app: AXUIElement) -> [AXUIElement] {
  var found: [AXUIElement] = []
  var next = (value(app, "AXWindows") as? [AXUIElement]) ?? []
  while !next.isEmpty && found.count < 5000 {
    let e = next.removeFirst()
    found.append(e)
    next.append(contentsOf: kids(e))
  }
  return found
}
// Every text of all windows in one look, or nil if any part could not be read.
// The functions above take such a part for an empty one.
func whole(_ app: AXUIElement) -> [String]? {
  var isRead = true
  func read(_ e: AXUIElement, _ name: String) -> AnyObject? {
    var out: CFTypeRef?
    switch AXUIElementCopyAttributeValue(e, name as CFString, &out) {
    case .success: return out
    case .noValue, .attributeUnsupported: return nil
    default: isRead = false; return nil
    }
  }
  guard var next = read(app, "AXWindows") as? [AXUIElement], !next.isEmpty else { return nil }
  var texts: [String] = []
  var at = 0
  while at < next.count {
    if at >= 20000 { return nil }
    let e = next[at]
    at += 1
    texts += ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue"].compactMap { read(e, $0) as? String }
    if let children = read(e, "AXChildren") {
      guard let some = children as? [AXUIElement] else { return nil }
      next += some
    }
    if !isRead { return nil }
  }
  return texts
}
func frame(_ e: AXUIElement) -> CGRect? {
  guard let place = value(e, "AXPosition"), let size = value(e, "AXSize") else { return nil }
  var p = CGPoint.zero, s = CGSize.zero
  AXValueGetValue(place as! AXValue, .cgPoint, &p); AXValueGetValue(size as! AXValue, .cgSize, &s)
  return CGRect(origin: p, size: s)
}
// The column of apps at the left edge of the window.
func isInBar(_ app: AXUIElement, _ e: AXUIElement) -> Bool {
  guard let window = ((value(app, "AXWindows") as? [AXUIElement]) ?? []).first, let all = frame(window), let one = frame(e) else { return false }
  return one.width > 0 && one.minX >= all.minX && one.maxX <= all.minX + 80
}
func find(_ app: AXUIElement, _ pattern: String, _ seconds: Double, inBar: Bool = false) -> (AXUIElement, String)? {
  let until = Date().addingTimeInterval(seconds)
  var asked = Date.distantPast
  repeat {
    // The app's pages can be read once it has heard this and then nothing more
    // of it for two seconds. In the first moment after its start it may hear
    // nothing, so this says it again, but not too often.
    if Date().timeIntervalSince(asked) > 3 {
      AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
      asked = Date()
    }
    for e in all(app) {
      for name in names(e) where name.range(of: pattern, options: .regularExpression) != nil && (!inBar || isInBar(app, e)) { return (e, name) }
    }
    Thread.sleep(forTimeInterval: 0.2)
  } while Date() < until
  return nil
}
// The menu bar comes a moment after the start, and an item may be off at first.
func item(_ app: AXUIElement, _ path: ArraySlice<String>) -> AXUIElement? {
  guard let bar = value(app, "AXMenuBar") else { return nil }
  var here = bar as! AXUIElement
  for word in path {
    var level = kids(here)
    if level.count == 1, (value(level[0], "AXRole") as? String) == "AXMenu" { level = kids(level[0]) }
    guard let next = level.first(where: { (value($0, "AXTitle") as? String) == word }) else { return nil }
    here = next
  }
  return (value(here, "AXEnabled") as? Bool) == false ? nil : here
}
// A new event takes over the keys that macOS believes to be held. After a
// Command-Q from here that is Command, so each event names its own.
func send(_ down: CGEvent?, _ up: CGEvent?) {
  down?.post(tap: .cghidEventTap); Thread.sleep(forTimeInterval: 0.03)
  up?.post(tap: .cghidEventTap); Thread.sleep(forTimeInterval: 0.05)
}

func press(_ code: UInt16, _ flags: CGEventFlags = []) {
  let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)
  let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
  down?.flags = flags; up?.flags = flags
  send(down, up)
}
func type(_ line: String) {
  for unit in line {
    if unit == "\n" { press(36); continue }
    let text = Array(String(unit).utf16)
    let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
    down?.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text)
    up?.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text)
    down?.flags = []; up?.flags = []
    send(down, up)
  }
}
func click(_ at: CGPoint) {
  let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: at, mouseButton: .left)
  let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: at, mouseButton: .left)
  down?.flags = []; up?.flags = []
  send(down, up)
}
// What the keys go to right now.
func focused(_ app: AXUIElement) -> String {
  guard let one = value(app, "AXFocusedUIElement") else { return "" }
  return (value(one as! AXUIElement, "AXValue") as? String) ?? ""
}

func screenReader() -> (CGFloat, CGFloat) -> AXUIElement? {
  let system = AXUIElementCreateSystemWide()
  return { x, y in
    var result: AXUIElement?
    guard AXUIElementCopyElementAtPosition(system, Float(x), Float(y), &result) == .success else { return nil }
    return result
  }
}

// Chromium can answer from its last hit while resolving this point asynchronously.
// Discard that first answer even when it is the field. Never choose between hits.
func confirmedHit(_ hit: () -> AXUIElement?) -> AXUIElement? {
  _ = hit()
  Thread.sleep(forTimeInterval: 0.3)
  let second = hit()
  Thread.sleep(forTimeInterval: 0.3)
  let third = hit()
  guard let second, let third, CFEqual(second, third) else { return nil }
  return third
}

// A single complete reading, retaining the elements for hit testing. Never
// return arbitrary page text. The caller supplies the fixed labels to report.
func chatReading(_ app: AXUIElement, _ field: String, _ labels: [String],
                 hit: (CGFloat, CGFloat) -> AXUIElement? = screenReader()) -> String? {
  var complete = true
  func read(_ e: AXUIElement, _ name: String) -> AnyObject? {
    var out: CFTypeRef?
    switch AXUIElementCopyAttributeValue(e, name as CFString, &out) {
    case .success: return out
    case .noValue, .attributeUnsupported: return nil
    default: complete = false; return nil
    }
  }
  guard let windows = read(app, "AXWindows") as? [AXUIElement], !windows.isEmpty else { return nil }
  var next = windows.map { ($0, $0) }
  var matches: [(String, AXUIElement, AXUIElement)] = []
  var fields: [AXUIElement] = []
  var at = 0
  while at < next.count {
    if at >= 20000 { return nil }
    let (e, window) = next[at]
    at += 1
    let texts = ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue"]
      .compactMap { read(e, $0) as? String }
    for label in labels where texts.contains(label) { matches.append((label, e, window)) }
    if texts.contains(field), let role = read(e, "AXRole") as? String,
       ["AXTextArea", "AXTextField"].contains(role) { fields.append(e) }
    if let children = read(e, "AXChildren") {
      guard let some = children as? [AXUIElement] else { return nil }
      next += some.map { ($0, window) }
    }
    if !complete { return nil }
  }

  func area(_ e: AXUIElement) -> AXUIElement? {
    var node = e
    for _ in 0..<64 {
      guard let role = value(node, "AXRole") as? String else { return nil }
      if role == "AXWebArea" { return node }
      guard let parent = value(node, "AXParent") else { return nil }
      node = parent as! AXUIElement
    }
    return nil
  }
  func valid(_ rect: CGRect) -> Bool {
    rect.size.width > 0 && rect.size.height > 0 &&
      [rect.minX, rect.minY, rect.maxX, rect.maxY].allSatisfy { $0.isFinite }
  }
  func bounds(_ e: AXUIElement) -> CGRect? {
    var p = CGPoint.zero, s = CGSize.zero
    guard let place = value(e, "AXPosition"), let size = value(e, "AXSize"),
          AXValueGetValue(place as! AXValue, .cgPoint, &p),
          AXValueGetValue(size as! AXValue, .cgSize, &s) else { return nil }
    let rect = CGRect(origin: p, size: s)
    return valid(rect) ? rect : nil
  }
  func coordinates(_ rect: CGRect) -> [CGFloat] {
    [rect.minX, rect.minY, rect.width, rect.height]
  }
  // AX and Core Graphics use the same global coordinates. A second display
  // could show a part outside the main display, so require a single one.
  var displays: UInt32 = 0
  let single = CGGetActiveDisplayList(0, nil, &displays) == .success && displays == 1
  let screen = CGDisplayBounds(CGMainDisplayID())
  let composer = fields.count == 1 ? fields.first : nil
  let box = composer.flatMap(bounds)
  let chat = composer.flatMap(area)
  // Follow only the third hit. A text area on the same page need not be this field.
  var hitPath: [[String: Any]] = []
  if let box, let composer, let top = confirmedHit({ hit(box.midX, box.midY) }) {
    var node = top
    for _ in 0..<64 {
      let role = value(node, "AXRole") as? String ?? "unknown"
      let same = CFEqual(node, composer)
      hitPath.append(["role": role, "field": same])
      if same || ["AXWebArea", "AXWindow", "AXApplication", "AXUnknown", "unknown"].contains(role) {
        break
      }
      guard let parent = value(node, "AXParent"),
            CFGetTypeID(parent) == AXUIElementGetTypeID() else { break }
      node = parent as! AXUIElement
    }
  } else {
    // Only a successful hit on another element can mean Chat is still behind it.
    complete = false
  }
  var rows: [[String: Any]] = []
  for (label, element, window) in matches {
    var row: [String: Any] = ["label": label, "role": value(element, "AXRole") as? String ?? "unknown",
                              "visible": "unknown", "overlap": "unknown"]
    defer { rows.append(row) }
    guard let original = bounds(element) else { continue }
    row["position"] = coordinates(original)
    if let box { row["overlap"] = original.intersects(box) }
    guard single, valid(screen), let frame = bounds(window) else { continue }
    row["window"] = coordinates(frame)
    row["screen"] = coordinates(screen)
    let rect = original.intersection(frame).intersection(screen)
    let other = area(element)
    if rect.isNull || rect.isEmpty {
      row["sampled"] = [CGFloat]()
      row["chatHits"] = 0
      if let chat, let other, !CFEqual(chat, other) { row["visible"] = false }
      continue
    }
    row["sampled"] = coordinates(rect)
    // Test the full intersection. A missing hit never counts as a covered point.
    let dx = min(1, rect.width / 4), dy = min(1, rect.height / 4)
    let points = [(rect.midX, rect.midY), (rect.minX + dx, rect.minY + dy),
                  (rect.maxX - dx, rect.minY + dy), (rect.minX + dx, rect.maxY - dy),
                  (rect.maxX - dx, rect.maxY - dy)]
    let hits = points.compactMap { hit($0.0, $0.1) }
    let pages = hits.compactMap(area)
    if let chat { row["chatHits"] = pages.filter { CFEqual($0, chat) }.count }
    if hits.contains(where: { CFEqual($0, element) }) {
      row["visible"] = true
    } else if let other, pages.contains(where: { CFEqual($0, other) }) {
      row["visible"] = true
    } else if let chat, let other, !CFEqual(chat, other), pages.count == points.count,
              pages.allSatisfy({ CFEqual($0, chat) }) { row["visible"] = false }
  }
  let result: [String: Any] = ["complete": complete, "hitPath": hitPath, "matches": rows]
  guard let data = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]) else { return nil }
  return String(data: data, encoding: .utf8)
}

if words.isEmpty { end("no words", 2) }
if words[0] == "trusted" { let yes = AXIsProcessTrusted(); end("may read and press: \(yes)", yes ? 0 : 1) }
if words[0] == "type" && words.count == 2 {
  type(words[1])
  exit(0)
}
if words[0] == "key" && (words.count == 2 || (words.count == 3 && words[2] == "cmd")), let code = UInt16(words[1]) {
  press(code, words.count == 3 ? .maskCommand : [])
  exit(0)
}
// Questions of macOS that are on the screen now, whoever caused them.
if words[0] == "prompts" && words.count == 1 {
  let askers = ["SecurityAgent", "UserNotificationCenter", "CoreServicesUIAgent", "universalAccessAuthWarn", "coreautha"]
  // The menu bar is always there, so an empty list was not read.
  guard let open = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]], !open.isEmpty else { end("no list", 1) }
  let found = open.compactMap { one -> String? in
    guard let name = one[kCGWindowOwnerName as String] as? String, let pid = one[kCGWindowOwnerPID as String] as? Int else { end("a window without a name", 1) }
    return askers.contains(name) ? "\(name):\(pid)" : nil
  }
  end(Array(Set(found)).sorted().joined(separator: "\n"), 0)
}
// What macOS tells apps about the way out of this Mac.
if words[0] == "path" && words.count == 1 {
  let monitor = NWPathMonitor()
  let hasAnswer = DispatchSemaphore(value: 0)
  var said = "unknown"
  monitor.pathUpdateHandler = { path in
    switch path.status {
    case .satisfied: said = "satisfied"
    case .unsatisfied: said = "unsatisfied"
    default: said = "unknown"
    }
    hasAnswer.signal()
  }
  monitor.start(queue: DispatchQueue(label: "path"))
  if hasAnswer.wait(timeout: .now() + 5) == .timedOut { end("no answer", 1) }
  end(said, 0)
}
// Asks for the app's key without a window, as another program would. The answer
// is the number from macOS only: 0 for "here it is", never the key.
if words[0] == "asks" && words.count == 2 {
  SecKeychainSetUserInteractionAllowed(false)
  var size: UInt32 = 0
  var secret: UnsafeMutableRawPointer?
  let name = words[1]
  let status = SecKeychainFindGenericPassword(nil, UInt32(name.utf8.count), name, 0, nil, &size, &secret, nil)
  if let secret { SecKeychainItemFreeContent(nil, secret) }
  end("\(status)", 0)
}
guard words.count >= 2, let pid = pid_t(words[0]) else { end("no such process", 2) }
let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 3)

switch words[1] {
case "chat" where words.count == 7:
  AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  guard let report = chatReading(app, words[2], Array(words.dropFirst(3))) else { end("unreadable", 1) }
  end(report, 0)
// Report only known controls and roles, never the contents of a field.
case "modelFocus" where words.count == 2:
  guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { end("not in front", 1) }
  guard let one = value(app, "AXFocusedUIElement") else { end("unknown", 0) }
  let element = one as! AXUIElement
  let labels = ["Look again", "Open its download page", "Show how", "Choose a model", "Ask a question"]
  let texts = names(element)
  if let label = labels.first(where: { texts.contains($0) }) { end(label, 0) }
  for attribute in ["AXSubrole", "AXRole"] {
    if let role = value(element, attribute) as? String,
       ["AXDialog", "AXGroup", "AXWebArea", "AXButton", "AXLink"].contains(role) { end(role, 0) }
  }
  end("other", 0)
case "composer" where words.count == 5:
  guard let seconds = Double(words[2]), seconds > 0, seconds <= 5 else { end("invalid limit", 2) }
  let deadline = ProcessInfo.processInfo.systemUptime + seconds
  // Accessibility may report the result after the input event has returned.
  // Read the focused field again without sending another event.
  repeat {
    if let one = value(app, "AXFocusedUIElement") {
      let e = one as! AXUIElement
      if let role = value(e, "AXRole") as? String, ["AXTextArea", "AXTextField"].contains(role),
         names(e).contains(words[3]), (value(e, "AXValue") as? String) == words[4],
         NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
         ProcessInfo.processInfo.systemUptime < deadline {
        end("composer", 0)
      }
    }
    let left = deadline - ProcessInfo.processInfo.systemUptime
    if left <= 0 { break }
    Thread.sleep(forTimeInterval: min(0.2, left))
  } while ProcessInfo.processInfo.systemUptime < deadline
  end("wrong focus or value", 1)
case "windows" where words.count == 2:
  guard let windows = value(app, "AXWindows") as? [AXUIElement] else { end("unavailable", 1) }
  print("Windows: \(windows.count)")
  for window in windows { print(names(window).joined(separator: " ")) }
  exit(0)
case "wait" where words.count == 4:
  if let (_, name) = find(app, words[3], Double(words[2]) ?? 5) { end(name, 0) }
  end("not there: \(words[3])", 1)
case "press" where words.count == 3 || (words.count == 4 && words[3] == "bar"):
  // The words of a button are often in a text inside it, so go up until something can be pressed.
  guard let (e, name) = find(app, words[2], 6, inBar: words.count == 4) else { end("not there: \(words[2])", 1) }
  var here: AXUIElement? = e
  for _ in 0..<4 {
    guard let one = here else { break }
    if AXUIElementPerformAction(one, "AXPress" as CFString) == .success { end("pressed \(name)", 0) }
    here = value(one, "AXParent").map { $0 as! AXUIElement }
  }
  end("cannot be pressed: \(name)", 1)
// A page can be read while it still loads behind another one or moves. This
// waits until a click on these words would reach them, at a place that stays.
case "top" where words.count == 4:
  // The words, something in them, or the button or the entry around them.
  func reaches(_ hit: AXUIElement, _ e: AXUIElement) -> Bool {
    func line(_ from: AXUIElement) -> [AXUIElement] {
      var all = [from]
      while all.count < 4, let parent = value(all[all.count - 1], "AXParent") { all.append(parent as! AXUIElement) }
      return all
    }
    if line(hit).contains(where: { CFEqual($0, e) }) { return true }
    guard let role = value(hit, "AXRole") as? String, ["AXButton", "AXPopUpButton", "AXComboBox", "AXMenuItem"].contains(role) else { return false }
    return line(e).contains { CFEqual($0, hit) }
  }
  let reach = screenReader()
  let start = Date(), seconds = Double(words[2]) ?? 5
  let waited = { String(format: "%.1f s", Date().timeIntervalSince(start)) }
  guard find(app, words[3], seconds) != nil else { end("not there after \(waited())", 1) }
  // Of the last look only, so one sight of another page long ago is no answer.
  var seen: String?
  repeat {
    seen = nil
    // The same one that `click` takes.
    if let e = all(app).first(where: { names($0).contains { $0.range(of: words[3], options: .regularExpression) != nil } }),
       let place = frame(e), let hit = confirmedHit({ reach(place.midX, place.midY) }) {
      if reaches(hit, e), frame(e) == place { end("on top after \(waited())", 0) }
      seen = "\((value(hit, "AXRole") as? String) ?? "unknown") \(names(hit).first ?? "")"
    }
    Thread.sleep(forTimeInterval: 0.2)
  } while Date().timeIntervalSince(start) < seconds
  guard let seen else { end("unclear after \(waited())", 1) }
  end("something else after \(waited()): \(seen)", 3)
case "click" where words.count >= 3:
  guard let (e, name) = find(app, words[2], 6), let place = value(e, "AXPosition"), let size = value(e, "AXSize") else { end("not there: \(words[2])", 1) }
  var p = CGPoint.zero, s = CGSize.zero
  AXValueGetValue(place as! AXValue, .cgPoint, &p); AXValueGetValue(size as! AXValue, .cgSize, &s)
  let at = CGPoint(x: words.last == "left" ? p.x + 16 : p.x + s.width / 2, y: p.y + s.height / 2)
  click(at)
  end("clicked \(name)", 0)
// THERE is on the page and GONE is not, in one look at all of it. Seen together
// ends this at once. Anything that could not be read is tried again, and says
// nothing in the end.
case "only" where words.count == 5:
  AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  let until = Date().addingTimeInterval(Double(words[2]) ?? 5)
  repeat {
    if let texts = whole(app) {
      let has = { (pattern: String) in texts.contains { $0.range(of: pattern, options: .regularExpression) != nil } }
      if has(words[4]) { end("both", 3) }
      if has(words[3]) { end("only", 0) }
    }
    Thread.sleep(forTimeInterval: 0.5)
  } while Date() < until
  end("unclear", 1)
case "front" where words.count == 2:
  let isFront = NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
  end("in front: \(isFront)", isFront ? 0 : 1)
case "focus" where words.count == 4:
  let until = Date().addingTimeInterval(Double(words[2]) ?? 5)
  repeat {
    if focused(app).range(of: words[3], options: .regularExpression) != nil { end("has the keys", 0) }
    Thread.sleep(forTimeInterval: 0.2)
  } while Date() < until
  end("something else has the keys", 1)
// Like `focus`, but by any name of it, so also for a button.
case "on" where words.count == 4:
  let until = Date().addingTimeInterval(Double(words[2]) ?? 5)
  repeat {
    if let one = value(app, "AXFocusedUIElement"), names(one as! AXUIElement).contains(where: { $0.range(of: words[3], options: .regularExpression) != nil }) { end("has the keys", 0) }
    Thread.sleep(forTimeInterval: 0.2)
  } while Date() < until
  end("something else has the keys", 1)
// A point inside something without words of its own. A small tab can have the
// name of the large table that it opens, so the largest one counts.
case "at" where words.count == 5:
  guard find(app, words[2], 6) != nil, let x = Double(words[3]), let y = Double(words[4]) else { end("not there: \(words[2])", 1) }
  let places = all(app).filter { names($0).contains { $0.range(of: words[2], options: .regularExpression) != nil } }.compactMap(frame)
  guard let place = places.max(by: { $0.width * $0.height < $1.width * $1.height }), place.width > x, place.height > y else { end("too small: \(words[2])", 1) }
  click(CGPoint(x: place.minX + x, y: place.minY + y))
  end("clicked", 0)
case "spot" where words.count == 4:
  guard let window = ((value(app, "AXWindows") as? [AXUIElement]) ?? []).first, let place = frame(window), let x = Double(words[2]), let y = Double(words[3]) else { end("no window", 1) }
  click(CGPoint(x: place.minX + place.width * x, y: place.minY + place.height * y))
  end("clicked", 0)
// Types and ends the app in one go, because another start of this program would
// take too long. Says the real time between the two, and if exactly this text came
// behind what the field had before.
case "last" where words.count == 5 && ["quit", "kill"].contains(words[3]):
  guard let wait = Double(words[4]), NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { end("not in front", 1) }
  let before = focused(app)
  AXUIElementSetMessagingTimeout(app, 0.1)
  type(words[2])
  let typed = DispatchTime.now().uptimeNanoseconds
  let due = typed + UInt64(wait * 1_000_000)
  var hasArrived = false
  while DispatchTime.now().uptimeNanoseconds < due {
    if !hasArrived { hasArrived = focused(app) == before + words[2] }
    Thread.sleep(forTimeInterval: 0.01)
  }
  let gap = (DispatchTime.now().uptimeNanoseconds - typed) / 1_000_000
  if words[3] == "quit" { press(12, .maskCommand) } else if kill(pid, SIGKILL) != 0 { end("not killed", 1) }
  end("gap \(gap) arrived \(hasArrived)", 0)
// The window gets this width and keeps its height. macOS may refuse, so it reads it again.
case "wide" where words.count == 3:
  guard let window = ((value(app, "AXWindows") as? [AXUIElement]) ?? []).first, let place = frame(window), let width = Double(words[2]) else { end("no window", 1) }
  var size = CGSize(width: width, height: place.height)
  guard let new = AXValueCreate(.cgSize, &size) else { end("no size", 1) }
  AXUIElementSetAttributeValue(window, "AXSize" as CFString, new)
  Thread.sleep(forTimeInterval: 0.5)
  let now = frame(window)?.width ?? 0
  end("wide \(Int(now))", now == width ? 0 : 1)
// Until the middle of it is inside the window, where a click can reach it.
case "scroll" where words.count == 3:
  guard let (e, name) = find(app, words[2], 6), let window = ((value(app, "AXWindows") as? [AXUIElement]) ?? []).first else { end("not there: \(words[2])", 1) }
  AXUIElementPerformAction(e, "AXScrollToVisible" as CFString)
  Thread.sleep(forTimeInterval: 0.5)
  guard let all = frame(window), let one = frame(e), all.contains(CGPoint(x: one.midX, y: one.midY)) else { end("outside: \(name)", 1) }
  end("inside \(name)", 0)
case "close" where words.count == 2:
  let windows = (value(app, "AXWindows") as? [AXUIElement]) ?? []
  guard let button = windows.compactMap({ value($0, "AXCloseButton") }).first else { end("no window", 1) }
  let close = button as! AXUIElement
  let isOn = (value(close, "AXEnabled") as? Bool) ?? true
  let isPressed = AXUIElementPerformAction(close, "AXPress" as CFString) == .success
  end("\(isPressed ? "pressed" : "cannot be pressed"), \(isOn ? "on" : "off")", isPressed ? 0 : 1)
// "item" only looks: whether it is there and can be chosen, and has a mark.
case "menu" where words.count >= 3, "item" where words.count >= 3:
  let until = Date().addingTimeInterval(10)
  var found = item(app, words.dropFirst(2))
  while found == nil && Date() < until {
    Thread.sleep(forTimeInterval: 0.2)
    found = item(app, words.dropFirst(2))
  }
  guard let found else { end("no menu \(words.last!)", 1) }
  if words[1] == "item" { end(((value(found, "AXMenuItemMarkChar") as? String) ?? "").isEmpty ? "plain" : "marked", 0) }
  let isChosen = AXUIElementPerformAction(found, "AXPress" as CFString) == .success
  end(isChosen ? "chose \(words.last!)" : "cannot be chosen", isChosen ? 0 : 1)
default:
  end("unknown words", 2)
}
