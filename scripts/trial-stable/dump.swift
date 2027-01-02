// dump PID: every text of the app's windows with its role, place and focus.
import AppKit
import ApplicationServices
let app = AXUIElementCreateApplication(pid_t(CommandLine.arguments[1])!)
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
Thread.sleep(forTimeInterval: 2.5)
func value(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var out: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &out) == .success ? out : nil
}
var count = 0
func walk(_ e: AXUIElement, _ depth: Int) {
  count += 1
  if count > 6000 { return }
  let role = value(e, "AXRole") as? String ?? "?"
  var names = ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue"].compactMap { key -> String? in
    guard let text = value(e, key) as? String, !text.isEmpty else { return nil }
    return "\(key.dropFirst(2))=\(text)"
  }
  if role == "AXWebArea", let url = value(e, "AXURL") as? URL { names.append("URL=\(url.absoluteString)") }
  let isFocused = (value(e, "AXFocused") as? Bool) == true
  if !names.isEmpty || isFocused {
    print(String(repeating: " ", count: min(depth, 30)) + role + (isFocused ? " *" : "") + " " + names.joined(separator: " | "))
  }
  for child in (value(e, "AXChildren") as? [AXUIElement]) ?? [] { walk(child, depth + 1) }
}
for window in (value(app, "AXWindows") as? [AXUIElement]) ?? [] { walk(window, 0) }
