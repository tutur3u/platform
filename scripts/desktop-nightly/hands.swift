// Reads and presses the windows of one app through macOS accessibility, as a
// screen reader would. It is compiled and used only on a hosted test Mac.
// hands trusted | hands type TEXT | hands key CODE | hands asks SERVICE
// hands PID wait SECONDS PATTERN | hands PID press PATTERN [bar]
// hands PID click PATTERN [left] | hands PID menu NAME...
// hands PID item NAME...
// hands PID close
import AppKit
import ApplicationServices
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
func send(_ down: CGEvent?, _ up: CGEvent?) {
  down?.post(tap: .cghidEventTap); Thread.sleep(forTimeInterval: 0.03)
  up?.post(tap: .cghidEventTap); Thread.sleep(forTimeInterval: 0.05)
}

if words.isEmpty { end("no words", 2) }
if words[0] == "trusted" { let yes = AXIsProcessTrusted(); end("may read and press: \(yes)", yes ? 0 : 1) }
if words[0] == "type" && words.count == 2 {
  for unit in words[1] {
    let text = Array(String(unit).utf16)
    let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
    down?.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text)
    up?.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text)
    send(down, up)
  }
  exit(0)
}
if words[0] == "key" && words.count == 2, let code = UInt16(words[1]) {
  send(CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true), CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false))
  exit(0)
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
case "click" where words.count >= 3:
  guard let (e, name) = find(app, words[2], 6), let place = value(e, "AXPosition"), let size = value(e, "AXSize") else { end("not there: \(words[2])", 1) }
  var p = CGPoint.zero, s = CGSize.zero
  AXValueGetValue(place as! AXValue, .cgPoint, &p); AXValueGetValue(size as! AXValue, .cgSize, &s)
  let at = CGPoint(x: words.last == "left" ? p.x + 16 : p.x + s.width / 2, y: p.y + s.height / 2)
  send(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: at, mouseButton: .left), CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: at, mouseButton: .left))
  end("clicked \(name)", 0)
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
